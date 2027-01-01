import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:path/path.dart' as p;

import '../js_runtime/host_crypto.dart';
import '../net/network_probe.dart';
import '../sources/source_racer.dart';

class CachedTrackEntry {
  CachedTrackEntry({
    required this.key,
    required this.filePath,
    required this.contentType,
    required this.sizeBytes,
    required this.lastAccessMs,
  });

  final String key;
  final String filePath;
  final String contentType;
  final int sizeBytes;
  int lastAccessMs;

  Map<String, dynamic> toJson() => {
        'key': key,
        'filePath': filePath,
        'contentType': contentType,
        'sizeBytes': sizeBytes,
        'lastAccessMs': lastAccessMs,
      };

  static CachedTrackEntry fromJson(Map<String, dynamic> j) => CachedTrackEntry(
        key: j['key'].toString(),
        filePath: j['filePath'].toString(),
        contentType: j['contentType']?.toString() ?? 'audio/mpeg',
        sizeBytes: (j['sizeBytes'] as num?)?.toInt() ?? 0,
        lastAccessMs: (j['lastAccessMs'] as num?)?.toInt() ?? 0,
      );
}

class _ActiveDownload {
  _ActiveDownload({
    required this.key,
    required this.partPath,
    required this.finalPath,
    required this.contentType,
    required this.expectedLength,
    this.upstreamUrl,
    this.cancelToken,
    this.tailRange,
  }) {
    // Prevent unhandled async errors in root Zone when no caller awaits waitForDownload().
    doneCompleter.future.ignore();
  }

  final String key;
  final String partPath;
  final String finalPath;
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

/// Local loopback (`127.0.0.1`) HTTP Range cache proxy + LRU audio cache store.
/// - Complete cached files can be played directly offline via `getCompleteFile(key)`.
/// - In-flight downloads stream concurrently via `http://127.0.0.1:<port>/track/<key>`
///   with HTTP `206 Partial Content` support so `just_audio` can seek smoothly.
/// - Deduplicates shared download tasks across foreground playback & queue prefetch.
class AudioCacheProxy {
  AudioCacheProxy({
    required String cacheDirPath,
    this.maxCacheBytes = 10 * 1024 * 1024 * 1024, // 10 GiB fixed cap
    this.onDownloadMeasured,
  }) : _cacheDir = Directory(cacheDirPath);

  final Directory _cacheDir;
  int maxCacheBytes;
  final void Function(AudioDownloadMetrics metrics)? onDownloadMeasured;

  HttpServer? _server;
  Future<void>? _ensureRunningFuture;
  String? _pinnedKey;
  final Map<String, CachedTrackEntry> _index = {};
  final Map<String, _ActiveDownload> _active = {};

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
        // Quick liveness probe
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
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0, shared: false);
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
      _persistIndex();
      return null;
    }
    entry.lastAccessMs = DateTime.now().millisecondsSinceEpoch;
    return f;
  }

  bool isDownloading(String key) => _active.containsKey(key);

  /// Starts streaming [validated] into local cache and returns the local loopback
  /// HTTP Range URL for immediate playback while caching in background.
  Future<Uri> startCachingStream(String key, ValidatedAudioStream validated) async {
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

  Future<void> _pumpDownload(_ActiveDownload dl, ValidatedAudioStream validated) async {
    IOSink? sink;
    final downloadStartMs = DateTime.now().millisecondsSinceEpoch;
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
        // Flush first chunk immediately, then every 16 KiB during initial 256 KiB for rapid
        // stream-while-cache playback start, scaling to 64 KiB batches once buffered.
        final flushThreshold = dl.writtenBytes < 256 * 1024 ? 16 * 1024 : 64 * 1024;
        if (dl.writtenBytes == 0 || unflushedBytes >= flushThreshold) {
          await sink.flush();
          dl.writtenBytes += unflushedBytes;
          unflushedBytes = 0;
          dl.notifyProgress();

          if (onDownloadMeasured != null) {
            final nowMs = DateTime.now().millisecondsSinceEpoch;
            final totalElapsed = nowMs - downloadStartMs;
            final deltaMs = nowMs - lastProgressReportMs;
            final deltaBytes = dl.writtenBytes - lastProgressBytes;
            final shouldEmitFirst =
                !emittedMidStream && dl.writtenBytes >= 256 * 1024 && totalElapsed >= 1500;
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
      // Guard against prematurely terminated chunked transfers with no Content-Length.
      if ((dl.expectedLength == null || dl.expectedLength! <= 0) && size < 4096) {
        throw Exception('Suspiciously short chunked audio stream ($size bytes)');
      }
      final finalFile = File(dl.finalPath);
      if (finalFile.existsSync()) finalFile.deleteSync();
      partFile.renameSync(dl.finalPath);

      _index[dl.key] = CachedTrackEntry(
        key: dl.key,
        filePath: dl.finalPath,
        contentType: dl.contentType,
        sizeBytes: size,
        lastAccessMs: DateTime.now().millisecondsSinceEpoch,
      );
      _persistIndex();
      evictToQuota();

      final nowMs = DateTime.now().millisecondsSinceEpoch;
      final reportBytes = emittedMidStream ? max(0, size - lastProgressBytes) : size;
      final reportDurationMs = emittedMidStream
          ? max(1, nowMs - lastProgressReportMs)
          : max(1, nowMs - downloadStartMs);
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

      final totalElapsed = max(1, DateTime.now().millisecondsSinceEpoch - downloadStartMs);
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
        req.response.headers.set(HttpHeaders.contentRangeHeader, 'bytes */$totalLen');
        await req.response.close();
        return;
      }
      final (start, end) = parsed;
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers.set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$totalLen');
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
    try {
      final upstreamReq = await client.getUrl(Uri.parse(url));
      upstreamReq.headers.set(HttpHeaders.rangeHeader, 'bytes=$start-$end');
      upstreamReq.headers.set(
        HttpHeaders.userAgentHeader,
        'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
      );
      final upstreamResp = await upstreamReq.close().timeout(const Duration(seconds: 6));
      if (upstreamResp.statusCode != HttpStatus.partialContent) {
        await upstreamResp.drain<void>().catchError((_) {});
        return false;
      }
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
      req.response.headers.set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$total');
      req.response.headers.set(HttpHeaders.contentTypeHeader, dl.contentType);
      req.response.contentLength = end - start + 1;
      await req.response.addStream(upstreamResp);
      await req.response.close();
      return true;
    } catch (_) {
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

    if (rangeHeader != null && rangeHeader.startsWith('bytes=') && total != null && total > 0) {
      final parsed = _parseRange(rangeHeader, total);
      if (parsed == null) {
        req.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
        req.response.headers.set(HttpHeaders.contentRangeHeader, 'bytes */$total');
        await req.response.close();
        return;
      }
      start = parsed.$1;
      end = parsed.$2;
      req.response.statusCode = HttpStatus.partialContent;
      req.response.headers.set(HttpHeaders.acceptRangesHeader, 'bytes');
      req.response.headers.set(HttpHeaders.contentRangeHeader, 'bytes $start-$end/$total');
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

    // Fast path for tail-moov M4A: serve tail Range requests immediately from parallel tail prefetch
    // without blocking on sequential mdat download.
    final tail = dl.tailRange;
    if (!dl.completed && tail != null && start >= tail.start) {
      final targetEnd = end ?? (total != null && total > 0 ? total - 1 : tail.end);
      if (targetEnd <= tail.end) {
        final data = tail.settled ? tail.cachedData : await tail.future.catchError((_) => null);
        if (data != null && start >= tail.start) {
          final sliceStart = start - tail.start;
          final sliceEnd = min(data.length, targetEnd - tail.start + 1);
          if (sliceEnd > sliceStart && sliceEnd - sliceStart == targetEnd - start + 1) {
            req.response.add(data.sublist(sliceStart, sliceEnd));
            await req.response.flush();
            await req.response.close();
            return;
          }
        }
      }
    }

    // On-demand upstream Range bypass when seeking far past currently cached bytes
    // (e.g. scrubbing forward in a large FLAC), so seeking never stalls waiting for sequential download.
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

    // Detect client disconnect (e.g. fast scrub cancelling prior HTTP Range request)
    // so we exit immediately instead of leaking spinning coroutines.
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
        final currentPath = dl.completed ? dl.finalPath : dl.partPath;
        final file = File(currentPath);
        final available = dl.completed
            ? (await file.exists() ? await file.length() : 0)
            : dl.writtenBytes;
        final targetEnd = end != null ? min(available, end + 1) : available;

        if (targetEnd > cursor && await file.exists()) {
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

        if (end != null && cursor > end) break;
        if (dl.completed || dl.error != null) break;

        // Flush any buffered bytes to ExoPlayer BEFORE waiting for the next network chunk so
        // stream-while-cache starts playing immediately instead of stalling in HttpResponse buffer.
        if (bufferedSinceFlush > 0) {
          await req.response.flush();
          bufferedSinceFlush = 0;
        }

        if (clientDisconnected) break;
        // Re-check after await: if _pumpDownload finished during flush(), loop back to drain
        // any remaining tail bytes from dl.finalPath instead of waiting on a closed stream.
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
          // Stream closed concurrently after final chunk; re-enter loop to flush tail bytes.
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
      end = endStr.isEmpty ? totalLen - 1 : min(totalLen - 1, int.tryParse(endStr) ?? totalLen - 1);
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
      total -= e.sizeBytes;
    }
    _persistIndex();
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
    _persistIndex();
  }

  bool _indexLoaded = false;

  void _loadIndex() {
    if (_indexLoaded) return;
    _indexLoaded = true;
    final idxFile = File(p.join(_cacheDir.path, 'index.json'));
    final indexedPaths = <String>{};
    if (idxFile.existsSync()) {
      try {
        final decoded = jsonDecode(idxFile.readAsStringSync());
        if (decoded is Map) {
          for (final entry in decoded.entries) {
            if (entry.value is Map) {
              final item = CachedTrackEntry.fromJson(Map<String, dynamic>.from(entry.value as Map));
              if (File(item.filePath).existsSync()) {
                _index[entry.key.toString()] = item;
                indexedPaths.add(p.normalize(item.filePath));
              }
            }
          }
        }
      } catch (_) {}
    }
    // Remove orphaned .part files, stale .tmp files, and unindexed audio files left by crashes.
    if (_cacheDir.existsSync()) {
      final idxNorm = p.normalize(idxFile.path);
      try {
        for (final entity in _cacheDir.listSync()) {
          if (entity is! File) continue;
          final norm = p.normalize(entity.path);
          if (norm == idxNorm) continue;
          if (norm.endsWith('.part') || norm.endsWith('.tmp') || !indexedPaths.contains(norm)) {
            try {
              entity.deleteSync();
            } catch (_) {}
          }
        }
      } catch (_) {}
    }
  }

  void _persistIndex() {
    if (!_cacheDir.existsSync()) _cacheDir.createSync(recursive: true);
    final idxPath = p.join(_cacheDir.path, 'index.json');
    final tmpFile = File('$idxPath.tmp');
    final data = {for (final e in _index.entries) e.key: e.value.toJson()};
    try {
      tmpFile.writeAsStringSync(jsonEncode(data));
      tmpFile.renameSync(idxPath);
    } catch (_) {
      try {
        if (tmpFile.existsSync()) tmpFile.deleteSync();
      } catch (_) {}
    }
  }

  Future<void> dispose() async {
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
  }
}
