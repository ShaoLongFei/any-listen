import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

import '../js_runtime/host_crypto.dart';
import '../net/network_probe.dart';
import '../sources/source_racer.dart';
import '../storage/mobile_database.dart';

class CachedTrackEntry {
  CachedTrackEntry({
    required this.key,
    required this.filePath,
    required this.contentType,
    required this.sizeBytes,
    required this.lastAccessMs,
    this.createdAtMs = 0,
    this.ext = 'mp3',
    this.trackKey,
    this.platform,
    this.quality,
  });

  final String key;
  final String filePath;
  final String contentType;
  final int sizeBytes;
  int lastAccessMs;
  final int createdAtMs;
  final String ext;
  final String? trackKey;
  final String? platform;
  final String? quality;
}

class _ActiveDownload {
  _ActiveDownload({
    required this.key,
    required this.partPath,
    required this.finalPath,
    required this.ext,
    required this.contentType,
    required this.expectedLength,
    this.upstreamUrl,
    this.cancelToken,
    this.tailRange,
  }) {
    doneCompleter.future.ignore();
  }

  final String key;
  final String partPath;
  final String finalPath;
  final String ext;
  final String contentType;
  final int? expectedLength;
  final String? upstreamUrl;
  final Object? cancelToken;
  TailRangePrefetch? tailRange;
  int writtenBytes = 0;
  bool completed = false;
  Object? error;
  final Completer<void> doneCompleter = Completer<void>();
  final StreamController<void> _progress = StreamController<void>.broadcast();

  Stream<void> get progressStream => _progress.stream;

  void notifyProgress() {
    if (!_progress.isClosed) _progress.add(null);
  }

  void finish([Object? err]) {
    error = err;
    completed = true;
    tailRange = null;
    notifyProgress();
    if (!doneCompleter.isCompleted) {
      if (err != null) {
        doneCompleter.completeError(err);
      } else {
        doneCompleter.complete();
      }
    }
    _progress.close();
  }
}

/// Local loopback (`127.0.0.1`) HTTP Range cache proxy + SQLite-backed LRU audio cache store.
///
/// Replaces the legacy `index.json` flat file with `cache.sqlite`'s
/// `audio_cache_entries` table:
/// - Atomic per-entry SQLite upserts instead of whole-index JSON rewrites.
/// - Persists `last_access_at` on `getCompleteFile()` hits (throttled per key)
///   so LRU eviction order survives process restarts!
/// - When constructed without an injected [MobileDatabase] (e.g. standalone unit
///   tests), opens a self-contained SQLite index `audio_cache_index.sqlite` in
///   [cacheDirPath] with the identical `audio_cache_entries` schema.
class AudioCacheProxy {
  AudioCacheProxy({
    required String cacheDirPath,
    this.maxCacheBytes = 10 * 1024 * 1024 * 1024, // 10 GiB fixed cap
    this.onDownloadMeasured,
    MobileDatabase? db,
    int Function()? nowMs,
    this.lruPersistThrottleMs = 1000,
  })  : _cacheDir = Directory(cacheDirPath),
        _db = db,
        _nowMs = nowMs ?? _defaultNowMs;

  static int _defaultNowMs() => DateTime.now().millisecondsSinceEpoch;

  final Directory _cacheDir;
  final MobileDatabase? _db;
  final int Function() _nowMs;
  final int lruPersistThrottleMs;
  int maxCacheBytes;
  final void Function(AudioDownloadMetrics metrics)? onDownloadMeasured;

  Database? _standaloneDb;
  HttpServer? _server;
  Future<void>? _ensureRunningFuture;
  String? _pinnedKey;
  final Map<String, CachedTrackEntry> _index = {};
  final Map<String, _ActiveDownload> _active = {};
  final Map<String, int> _lastPersistedAccessMs = {};
  final Map<String, int> _pendingAccessUpdates = {};
  bool _indexLoaded = false;

  int get port => _server?.port ?? 0;

  static String cacheKey(String trackId, String quality) =>
      HostCrypto.sha256('$trackId::$quality').substring(0, 32);

  Future<void> ensureRunning() {
    final inFlight = _ensureRunningFuture;
    if (inFlight != null) return inFlight;
    final fut = _doEnsureRunning().whenComplete(() {
      _ensureRunningFuture = null;
    });
    _ensureRunningFuture = fut;
    return fut;
  }

  Future<void> _doEnsureRunning() async {
    if (!_cacheDir.existsSync()) {
      _cacheDir.createSync(recursive: true);
    }
    _loadIndex();
    if (_server != null) {
      try {
        final s = await Socket.connect(
          InternetAddress.loopbackIPv4,
          _server!.port,
          timeout: const Duration(milliseconds: 300),
        );
        s.destroy();
        return;
      } catch (_) {
        await _server?.close(force: true);
        _server = null;
      }
    }
    _server =
        await HttpServer.bind(InternetAddress.loopbackIPv4, 0, shared: false);
    _server!.listen(_handleRequest);
  }

  void setPinnedKey(String? key) {
    _pinnedKey = key;
  }

  File? getCompleteFile(String key) {
    _loadIndex();
    final entry = _index[key];
    if (entry == null) return null;
    final f = File(entry.filePath);
    if (!f.existsSync() || f.lengthSync() <= 0) {
      _index.remove(key);
      _deleteEntryRow(key);
      return null;
    }
    final now = _nowMs();
    entry.lastAccessMs = now;
    final lastPersisted = _lastPersistedAccessMs[key] ?? 0;
    if (lruPersistThrottleMs <= 0 || now - lastPersisted >= lruPersistThrottleMs) {
      _touchAccessRow(key, now);
      _lastPersistedAccessMs[key] = now;
      _pendingAccessUpdates.remove(key);
    } else {
      _pendingAccessUpdates[key] = now;
    }
    return f;
  }

  /// Flushes any throttled `last_access_at` updates to SQLite immediately.
  void flushPendingAccessUpdates() {
    if (_pendingAccessUpdates.isEmpty) return;
    final snapshot = Map<String, int>.from(_pendingAccessUpdates);
    _pendingAccessUpdates.clear();
    snapshot.forEach((key, ts) {
      _touchAccessRow(key, ts);
      _lastPersistedAccessMs[key] = ts;
    });
  }

  bool isDownloading(String key) => _active.containsKey(key);

  /// Starts streaming [validated] into local cache and returns the local loopback
  /// HTTP Range URL for immediate playback while caching in background.
  Future<Uri> startCachingStream(
    String key,
    ValidatedAudioStream validated,
  ) async {
    await ensureRunning();

    final complete = getCompleteFile(key);
    if (complete != null) {
      validated.cancelToken.cancel('already cached');
      return Uri.parse('http://127.0.0.1:${_server!.port}/track/$key');
    }

    if (_active.containsKey(key)) {
      validated.cancelToken.cancel('duplicate active download');
      return Uri.parse('http://127.0.0.1:${_server!.port}/track/$key');
    }

    final ext = validated.fileType;
    final finalPath = p.join(_cacheDir.path, '$key.$ext');
    final partPath = p.join(_cacheDir.path, '$key.$ext.part');
    final partFile = File(partPath);
    if (partFile.existsSync()) partFile.deleteSync();

    final dl = _ActiveDownload(
      key: key,
      partPath: partPath,
      finalPath: finalPath,
      ext: ext,
      contentType: validated.contentType,
      expectedLength: validated.contentLength,
      upstreamUrl: validated.url,
      cancelToken: validated.cancelToken,
      tailRange: validated.tailRange,
    );
    _active[key] = dl;

    unawaited(_pumpDownload(dl, validated));
    return Uri.parse('http://127.0.0.1:${_server!.port}/track/$key');
  }

  Future<void> waitForDownload(String key) async {
    final dl = _active[key];
    if (dl != null) {
      await dl.doneCompleter.future;
    }
  }

  void _emitDownloadMetrics(AudioDownloadMetrics metrics) {
    final cb = onDownloadMeasured;
    if (cb == null) return;
    try {
      cb(metrics);
    } catch (_) {}
  }

  Future<void> _pumpDownload(
    _ActiveDownload dl,
    ValidatedAudioStream validated,
  ) async {
    IOSink? sink;
    final downloadStartMs = _nowMs();
    var lastProgressReportMs = downloadStartMs;
    var lastProgressBytes = 0;
    var emittedMidStream = false;
    try {
      sink = File(dl.partPath).openWrite();
      var unflushedBytes = 0;
      await for (final chunk in validated.combinedStream()) {
        if (chunk.isEmpty) continue;
        sink.add(chunk);
        unflushedBytes += chunk.length;
        final flushThreshold =
            dl.writtenBytes < 256 * 1024 ? 16 * 1024 : 64 * 1024;
        if (dl.writtenBytes == 0 || unflushedBytes >= flushThreshold) {
          await sink.flush();
          dl.writtenBytes += unflushedBytes;
          unflushedBytes = 0;
          dl.notifyProgress();

          if (onDownloadMeasured != null) {
            final nowMs = _nowMs();
            final totalElapsed = nowMs - downloadStartMs;
            final deltaMs = nowMs - lastProgressReportMs;
            final deltaBytes = dl.writtenBytes - lastProgressBytes;
            final shouldEmitFirst = !emittedMidStream &&
                dl.writtenBytes >= 256 * 1024 &&
                totalElapsed >= 1500;
            final shouldEmitPeriodic =
                emittedMidStream && deltaMs >= 3000 && deltaBytes >= 32 * 1024;
            if (shouldEmitFirst || shouldEmitPeriodic) {
              emittedMidStream = true;
              lastProgressReportMs = nowMs;
              lastProgressBytes = dl.writtenBytes;
              _emitDownloadMetrics(
                AudioDownloadMetrics(
                  bytes: deltaBytes,
                  durationMs: max(1, deltaMs),
                  ttfbMs: null,
                  completed: false,
                  success: true,
                  startedAtMs: downloadStartMs,
                ),
              );
            }
          }
        }
      }
      if (validated.cancelToken.isCancelled) {
        throw Exception('Download canceled');
      }
      if (unflushedBytes > 0) {
        await sink.flush();
        dl.writtenBytes += unflushedBytes;
        unflushedBytes = 0;
        dl.notifyProgress();
      }
      await sink.flush();
      await sink.close();
      sink = null;

      final partFile = File(dl.partPath);
      final size = partFile.lengthSync();
      if (size <= 0) {
        throw Exception('Empty audio stream');
      }
      if (dl.expectedLength != null &&
          dl.expectedLength! > 0 &&
          size < dl.expectedLength!) {
        throw Exception('Incomplete audio stream ($size/${dl.expectedLength})');
      }
      if ((dl.expectedLength == null || dl.expectedLength! <= 0) &&
          size < 4096) {
        throw Exception('Suspiciously short chunked audio stream ($size bytes)');
      }
      final finalFile = File(dl.finalPath);
      if (finalFile.existsSync()) finalFile.deleteSync();
      partFile.renameSync(dl.finalPath);

      final now = _nowMs();
      final entry = CachedTrackEntry(
        key: dl.key,
        filePath: dl.finalPath,
        contentType: dl.contentType,
        sizeBytes: size,
        lastAccessMs: now,
        createdAtMs: now,
        ext: dl.ext,
      );
      _index[dl.key] = entry;
      _upsertEntryRow(entry);
      _lastPersistedAccessMs[dl.key] = now;
      evictToQuota();

      final reportBytes =
          emittedMidStream ? max(0, size - lastProgressBytes) : size;
      final reportDurationMs = emittedMidStream
          ? max(1, now - lastProgressReportMs)
          : max(1, now - downloadStartMs);
      _emitDownloadMetrics(
        AudioDownloadMetrics(
          bytes: reportBytes,
          durationMs: reportDurationMs,
          ttfbMs: validated.streamTtfbMs,
          completed: true,
          success: true,
          startedAtMs: downloadStartMs,
        ),
      );
      dl.finish();
    } catch (e) {
      try {
        await sink?.close();
      } catch (_) {}
      final partFile = File(dl.partPath);
      if (partFile.existsSync()) {
        try {
          partFile.deleteSync();
        } catch (_) {}
      }

      final totalElapsed = max(1, _nowMs() - downloadStartMs);
      _emitDownloadMetrics(
        AudioDownloadMetrics(
          bytes: dl.writtenBytes,
          durationMs: totalElapsed,
          ttfbMs: validated.streamTtfbMs,
          completed: false,
          success: false,
          canceled: validated.cancelToken.isCancelled,
          startedAtMs: downloadStartMs,
        ),
      );
      dl.finish(e);
    } finally {
      _active.remove(dl.key);
    }
  }

  Future<void> _handleRequest(HttpRequest req) async {
    try {
      final segs = req.uri.pathSegments;
      if (segs.length != 2 || segs[0] != 'track') {
        req.response.statusCode = HttpStatus.notFound;
        await req.response.close();
        return;
      }
      final key = segs[1];

      final complete = getCompleteFile(key);
      if (complete != null) {
        final entry = _index[key]!;
        await _serveCompleteFile(req, complete, entry.contentType);
        return;
      }

      final active = _active[key];
      if (active != null) {
        await _serveActiveDownload(req, active);
        return;
      }

      req.response.statusCode = HttpStatus.notFound;
      await req.response.close();
    } catch (_) {
      try {
        await req.response.close();
      } catch (_) {}
    }
  }

  Future<void> _serveCompleteFile(
    HttpRequest req,
    File file,
    String contentType,
  ) async {
    final totalLen = file.lengthSync();
    final rangeHeader = req.headers.value(HttpHeaders.rangeHeader);
    req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
    req.response.headers.set(HttpHeaders.contentTypeHeader, contentType);

    if (rangeHeader != null && rangeHeader.startsWith('bytes=')) {
      final parsed = _parseRange(rangeHeader, totalLen);
      if (parsed == null) {
        req.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
        req.response.headers
            .set(HttpHeaders.contentRangeHeader, 'bytes */$totalLen');
        await req.response.close();
        return;
      }
      final (start, end) = parsed;
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers
          .set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$totalLen');
      req.response.contentLength = end - start + 1;
      if (req.method == 'HEAD') {
        await req.response.close();
        return;
      }
      await req.response.addStream(file.openRead(start, end + 1));
      await req.response.close();
      return;
    }

    req.response.statusCode = HttpStatus.ok;
    req.response.contentLength = totalLen;
    if (req.method == 'HEAD') {
      await req.response.close();
      return;
    }
    await req.response.addStream(file.openRead());
    await req.response.close();
  }

  Future<bool> _tryProxyUpstreamRange(
    HttpRequest req,
    _ActiveDownload dl, {
    required int start,
    required int end,
    required int total,
  }) async {
    final url = dl.upstreamUrl;
    if (url == null || url.isEmpty || !url.startsWith('http')) return false;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    var responseStarted = false;
    try {
      final upstreamReq = await client.getUrl(Uri.parse(url));
      upstreamReq.headers.set(HttpHeaders.rangeHeader, 'bytes=$start-$end');
      upstreamReq.headers.set(
        HttpHeaders.userAgentHeader,
        'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
      );
      final upstreamResp =
          await upstreamReq.close().timeout(const Duration(seconds: 6));
      if (upstreamResp.statusCode != HttpStatus.partialContent) {
        await upstreamResp.drain<void>().catchError((_) {});
        return false;
      }
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
      req.response.headers
          .set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$total');
      req.response.headers.set(HttpHeaders.contentTypeHeader, dl.contentType);
      req.response.contentLength = end - start + 1;
      responseStarted = true;
      await req.response.addStream(upstreamResp);
      await req.response.close();
      return true;
    } catch (_) {
      if (responseStarted) {
        try {
          await req.response.close();
        } catch (_) {}
        return true;
      }
      return false;
    } finally {
      client.close(force: true);
    }
  }

  Future<void> _serveActiveDownload(HttpRequest req, _ActiveDownload dl) async {
    final total = dl.expectedLength;
    final rangeHeader = req.headers.value(HttpHeaders.rangeHeader);
    var start = 0;
    int? end;

    if (rangeHeader != null &&
        rangeHeader.startsWith('bytes=') &&
        total != null &&
        total > 0) {
      final parsed = _parseRange(rangeHeader, total);
      if (parsed == null) {
        req.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
        req.response.headers
            .set(HttpHeaders.contentRangeHeader, 'bytes */$total');
        await req.response.close();
        return;
      }
      start = parsed.$1;
      end = parsed.$2;
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
      req.response.headers
          .set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$total');
      req.response.contentLength = end - start + 1;
    } else {
      req.response.statusCode = HttpStatus.ok;
      if (total != null && total > 0) {
        req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
        req.response.contentLength = total;
      }
    }
    req.response.headers.set(HttpHeaders.contentTypeHeader, dl.contentType);

    if (req.method == 'HEAD') {
      await req.response.close();
      return;
    }

    final tail = dl.tailRange;
    if (!dl.completed && tail != null && start >= tail.start) {
      final targetEnd =
          end ?? (total != null && total > 0 ? total - 1 : tail.end);
      if (targetEnd <= tail.end) {
        final data = tail.settled
            ? tail.cachedData
            : await tail.future.catchError((_) => null);
        if (data != null && start >= tail.start) {
          final sliceStart = start - tail.start;
          final sliceEnd = min(data.length, targetEnd - tail.start + 1);
          if (sliceEnd > sliceStart &&
              sliceEnd - sliceStart == targetEnd - start + 1) {
            req.response.add(data.sublist(sliceStart, sliceEnd));
            await req.response.flush();
            await req.response.close();
            return;
          }
        }
      }
    }

    if (!dl.completed &&
        total != null &&
        total > 0 &&
        end != null &&
        start > dl.writtenBytes + 512 * 1024) {
      final proxied = await _tryProxyUpstreamRange(
        req,
        dl,
        start: start,
        end: end,
        total: total,
      );
      if (proxied) return;
    }

    var clientDisconnected = false;
    final disconnectCompleter = Completer<void>();
    req.response.done.then(
      (_) {
        clientDisconnected = true;
        if (!disconnectCompleter.isCompleted) disconnectCompleter.complete();
      },
      onError: (_) {
        clientDisconnected = true;
        if (!disconnectCompleter.isCompleted) disconnectCompleter.complete();
      },
    );

    var cursor = start;
    var bufferedSinceFlush = 0;
    RandomAccessFile? raf;
    String? rafPath;

    try {
      while (!clientDisconnected) {
        final wasCompleted = dl.completed;
        final currentPath = wasCompleted ? dl.finalPath : dl.partPath;
        final file = File(currentPath);
        final fileExists = await file.exists();
        if (!fileExists) {
          // Download may have just renamed partPath -> finalPath between reading
          // `dl.completed` and checking `file.exists()`. Retry against `finalPath`
          // instead of truncating the response early.
          if (!wasCompleted && dl.completed && dl.error == null) {
            continue;
          }
          if (dl.error != null || (wasCompleted && dl.completed)) {
            break;
          }
        } else {
          final available = wasCompleted ? await file.length() : dl.writtenBytes;
          final targetEnd = end != null ? min(available, end + 1) : available;

          if (targetEnd > cursor) {
            if (raf == null || rafPath != currentPath) {
              await raf?.close().catchError((_) {});
              raf = await file.open(mode: FileMode.read);
              rafPath = currentPath;
            }
            await raf.setPosition(cursor);
            final toRead = targetEnd - cursor;
            final chunk = await raf.read(min(toRead, 64 * 1024));
            if (chunk.isNotEmpty) {
              if (clientDisconnected) break;
              req.response.add(chunk);
              cursor += chunk.length;
              bufferedSinceFlush += chunk.length;
              if (bufferedSinceFlush >= 256 * 1024) {
                await req.response.flush();
                bufferedSinceFlush = 0;
              }
              continue;
            }
          }
        }

        if (end != null && cursor > end) break;
        if (dl.error != null) break;
        if (dl.completed) {
          // If the download completed mid-iteration while we were inspecting `partPath`,
          // loop once more to drain all remaining bytes from `finalPath`.
          if (!wasCompleted) continue;
          break;
        }

        if (bufferedSinceFlush > 0) {
          await req.response.flush();
          bufferedSinceFlush = 0;
        }

        if (clientDisconnected) break;
        if (dl.completed || dl.error != null) continue;

        try {
          await Future.any<void>([
            dl.progressStream.first,
            disconnectCompleter.future,
          ]).timeout(
            const Duration(seconds: 2),
            onTimeout: () {},
          );
        } on StateError {
          // Stream closed concurrently after final chunk.
        }
      }
    } finally {
      await raf?.close().catchError((_) {});
    }

    if (!clientDisconnected) {
      await req.response.close();
    }
  }

  static (int, int)? _parseRange(String header, int totalLen) {
    final spec = header.substring('bytes='.length).split(',').first.trim();
    final dash = spec.indexOf('-');
    if (dash < 0) return null;
    final startStr = spec.substring(0, dash).trim();
    final endStr = spec.substring(dash + 1).trim();
    int start;
    int end;
    if (startStr.isEmpty) {
      final suffix = int.tryParse(endStr);
      if (suffix == null || suffix <= 0) return null;
      start = max(0, totalLen - suffix);
      end = totalLen - 1;
    } else {
      final s = int.tryParse(startStr);
      if (s == null || s < 0 || s >= totalLen) return null;
      start = s;
      end = endStr.isEmpty
          ? totalLen - 1
          : min(totalLen - 1, int.tryParse(endStr) ?? totalLen - 1);
    }
    if (start > end) return null;
    return (start, end);
  }

  int totalCacheBytes() {
    _loadIndex();
    var sum = 0;
    for (final e in _index.values) {
      sum += e.sizeBytes;
    }
    return sum;
  }

  int get cachedTrackCount {
    _loadIndex();
    return _index.length;
  }

  String get cacheDirectoryPath => _cacheDir.path;

  void evictToQuota() {
    _loadIndex();
    flushPendingAccessUpdates();
    var total = totalCacheBytes();
    if (total <= maxCacheBytes) return;

    final entries = _index.values
        .where((e) => e.key != _pinnedKey && !_active.containsKey(e.key))
        .toList()
      ..sort((a, b) => a.lastAccessMs.compareTo(b.lastAccessMs));

    for (final e in entries) {
      if (total <= maxCacheBytes) break;
      final f = File(e.filePath);
      if (f.existsSync()) {
        try {
          f.deleteSync();
        } catch (_) {}
      }
      _index.remove(e.key);
      _deleteEntryRow(e.key);
      total -= e.sizeBytes;
    }
  }

  void clearAllCache() {
    _loadIndex();
    for (final e in List<CachedTrackEntry>.from(_index.values)) {
      if (e.key == _pinnedKey) continue;
      final f = File(e.filePath);
      if (f.existsSync()) {
        try {
          f.deleteSync();
        } catch (_) {}
      }
      _index.remove(e.key);
    }
    _clearEntryRows(exceptKey: _pinnedKey);
  }

  // ---- SQLite Backing (`cache.sqlite` `audio_cache_entries`) ----

  Database _ensureStandaloneDb() {
    final existing = _standaloneDb;
    if (existing != null) return existing;
    if (!_cacheDir.existsSync()) {
      _cacheDir.createSync(recursive: true);
    }
    final dbPath = p.join(_cacheDir.path, 'audio_cache_index.sqlite');
    final db = sqlite3.open(dbPath);
    db.execute('PRAGMA journal_mode = WAL;');
    db.execute('PRAGMA synchronous = NORMAL;');
    db.execute('''
      CREATE TABLE IF NOT EXISTS audio_cache_entries (
        cache_key       TEXT PRIMARY KEY,
        track_key       TEXT,
        platform        TEXT,
        quality         TEXT,
        ext             TEXT NOT NULL,
        content_type    TEXT NOT NULL DEFAULT 'audio/mpeg',
        file_path       TEXT NOT NULL,
        size_bytes      INTEGER NOT NULL DEFAULT 0,
        status          TEXT NOT NULL CHECK (status IN ('partial', 'complete', 'failed')),
        last_access_at  INTEGER NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audio_cache_lru ON audio_cache_entries (status, last_access_at);
    ''');
    _standaloneDb = db;
    return db;
  }

  List<AudioCacheEntryRow> _readAllEntryRows() {
    if (_db != null) {
      return _db.listAudioCacheEntries(status: 'complete');
    }
    final sdb = _ensureStandaloneDb();
    final rows = sdb.select(
      "SELECT * FROM audio_cache_entries WHERE status = 'complete'",
    );
    return rows
        .map(
          (r) => AudioCacheEntryRow(
            cacheKey: r['cache_key'].toString(),
            trackKey: r['track_key']?.toString(),
            platform: r['platform']?.toString(),
            quality: r['quality']?.toString(),
            ext: r['ext'].toString(),
            contentType: r['content_type']?.toString() ?? 'audio/mpeg',
            filePath: r['file_path'].toString(),
            sizeBytes: (r['size_bytes'] as num?)?.toInt() ?? 0,
            status: r['status']?.toString() ?? 'complete',
            lastAccessAt: (r['last_access_at'] as num?)?.toInt() ?? 0,
            createdAt: (r['created_at'] as num?)?.toInt() ?? 0,
          ),
        )
        .toList();
  }

  void _upsertEntryRow(CachedTrackEntry entry) {
    final row = AudioCacheEntryRow(
      cacheKey: entry.key,
      trackKey: entry.trackKey,
      platform: entry.platform,
      quality: entry.quality,
      ext: entry.ext,
      contentType: entry.contentType,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes,
      status: 'complete',
      lastAccessAt: entry.lastAccessMs,
      createdAt: entry.createdAtMs,
    );
    if (_db != null) {
      _db.upsertAudioCacheEntry(row);
      return;
    }
    final sdb = _ensureStandaloneDb();
    sdb.execute(
      '''
      INSERT INTO audio_cache_entries (
        cache_key, track_key, platform, quality, ext, content_type,
        file_path, size_bytes, status, last_access_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'complete', ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        ext = excluded.ext,
        content_type = excluded.content_type,
        file_path = excluded.file_path,
        size_bytes = excluded.size_bytes,
        status = 'complete',
        last_access_at = excluded.last_access_at
      ''',
      [
        row.cacheKey,
        row.trackKey,
        row.platform,
        row.quality,
        row.ext,
        row.contentType,
        row.filePath,
        row.sizeBytes,
        row.lastAccessAt,
        row.createdAt,
      ],
    );
  }

  void _touchAccessRow(String key, int lastAccessAt) {
    if (_db != null) {
      _db.touchAudioCacheAccess(key, lastAccessAt);
      return;
    }
    final sdb = _ensureStandaloneDb();
    sdb.execute(
      'UPDATE audio_cache_entries SET last_access_at = ? WHERE cache_key = ?',
      [lastAccessAt, key],
    );
  }

  void _deleteEntryRow(String key) {
    if (_db != null) {
      _db.deleteAudioCacheEntry(key);
      return;
    }
    final sdb = _ensureStandaloneDb();
    sdb.execute('DELETE FROM audio_cache_entries WHERE cache_key = ?', [key]);
  }

  void _clearEntryRows({String? exceptKey}) {
    if (_db != null) {
      _db.clearAudioCacheEntries(exceptKey: exceptKey);
      return;
    }
    final sdb = _ensureStandaloneDb();
    if (exceptKey != null && exceptKey.isNotEmpty) {
      sdb.execute(
        'DELETE FROM audio_cache_entries WHERE cache_key != ?',
        [exceptKey],
      );
    } else {
      sdb.execute('DELETE FROM audio_cache_entries');
    }
  }

  void _loadIndex() {
    if (_indexLoaded) return;
    _indexLoaded = true;
    final indexedPaths = <String>{};
    final rows = _readAllEntryRows();
    for (final row in rows) {
      if (File(row.filePath).existsSync()) {
        _index[row.cacheKey] = CachedTrackEntry(
          key: row.cacheKey,
          filePath: row.filePath,
          contentType: row.contentType,
          sizeBytes: row.sizeBytes,
          lastAccessMs: row.lastAccessAt,
          createdAtMs: row.createdAt,
          ext: row.ext,
          trackKey: row.trackKey,
          platform: row.platform,
          quality: row.quality,
        );
        indexedPaths.add(p.normalize(row.filePath));
      } else {
        _deleteEntryRow(row.cacheKey);
      }
    }

    // Remove orphaned .part/.tmp files and unindexed files left by crashes.
    if (_cacheDir.existsSync()) {
      final standaloneBase = p.normalize(
        p.join(_cacheDir.path, 'audio_cache_index.sqlite'),
      );
      try {
        for (final entity in _cacheDir.listSync()) {
          if (entity is! File) continue;
          final norm = p.normalize(entity.path);
          if (norm == standaloneBase ||
              norm == '$standaloneBase-wal' ||
              norm == '$standaloneBase-shm') {
            continue;
          }
          if (norm.endsWith('.part') ||
              norm.endsWith('.tmp') ||
              !indexedPaths.contains(norm)) {
            try {
              entity.deleteSync();
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
  }

  Future<void> dispose() async {
    flushPendingAccessUpdates();
    for (final dl in List<_ActiveDownload>.from(_active.values)) {
      final ct = dl.cancelToken;
      if (ct != null) {
        try {
          (ct as dynamic).cancel('proxy disposed');
        } catch (_) {}
      }
    }
    await _server?.close(force: true);
    _server = null;
    _standaloneDb?.close();
    _standaloneDb = null;
  }
}
