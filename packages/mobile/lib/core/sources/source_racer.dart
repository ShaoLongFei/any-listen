import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../net/fast_http_client.dart';

/// Audio stream signature & minimum expected byte validation ported from
/// `packages/shared/app/modules/resources/race.ts`.
class AudioStreamValidator {
  const AudioStreamValidator._();

  static String? detectMediaType(Uint8List bytes) {
    if (bytes.length < 4) return null;
    bool tag(int offset, String ascii) {
      if (bytes.length < offset + ascii.length) return false;
      for (var i = 0; i < ascii.length; i++) {
        if (bytes[offset + i] != ascii.codeUnitAt(i)) return false;
      }
      return true;
    }

    if (tag(0, 'fLaC')) return 'flac';
    if (tag(0, 'OggS')) return 'ogg';
    if (bytes.length >= 8 && tag(4, 'ftyp')) return 'm4a';
    if (bytes.length >= 12 && tag(0, 'RIFF') && tag(8, 'WAVE')) return 'wav';
    if (tag(0, 'ID3') || (bytes[0] == 0xff && (bytes[1] & 0xe0) == 0xe0)) {
      return 'mp3';
    }
    return null;
  }

  static int parseIntervalSeconds(String? interval) {
    if (interval == null || interval.trim().isEmpty) return 0;
    final parts = interval.trim().split(':').map(int.tryParse).toList();
    if (parts.any((n) => n == null || n < 0)) return 0;
    if (parts.length == 2) return parts[0]! * 60 + parts[1]!;
    if (parts.length == 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
    return 0;
  }

  static const Map<String, int> _platformMinBytesPerSec = {
    'tx': 10000, // 80 kbps effective: rejects 60s (938KB) and 120s (1.88MB) QQ VIP previews
    'kg': 9500, // 76 kbps effective
    'kw': 9500, // 76 kbps effective
    'mg': 8500, // 68 kbps effective: rejects 38–42s Migu previews while allowing 96k AAC live cuts
    'wy': 6500, // 52 kbps effective: safely below 64 kbps podcasts
  };
  static const int _defaultMinBytesPerSec = 6500;

  /// Proportional platform-aware minimum byte floor for songs >= 45s to reject VIP/trial clips.
  static int minExpectedAudioBytes(String? interval, {String? platform}) {
    final seconds = parseIntervalSeconds(interval);
    if (seconds < 45) return 0;
    final key = (platform ?? '').toLowerCase();
    final bytesPerSec = _platformMinBytesPerSec[key] ?? _defaultMinBytesPerSec;
    return seconds * bytesPerSec;
  }

  static bool isAllowedMime(String? rawContentType) {
    if (rawContentType == null || rawContentType.trim().isEmpty) return true;
    final mime = rawContentType.split(';').first.trim().toLowerCase();
    return mime.startsWith('audio/') ||
        mime == 'application/octet-stream' ||
        mime == 'application/ogg' ||
        mime == 'video/mp4';
  }

  static const int defaultFallbackTailBytes = 256 * 1024;
  static const int defaultMaxTailMoovBytes = 2 * 1024 * 1024;

  static int _readU32BE(Uint8List b, int off) =>
      ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) & 0xffffffff;

  static bool _tagAt(Uint8List b, int off, String ascii) {
    if (off < 0 || off + ascii.length > b.length) return false;
    for (var i = 0; i < ascii.length; i++) {
      if (b[off + i] != ascii.codeUnitAt(i)) return false;
    }
    return true;
  }

  /// Detects when an M4A/MP4 stream stores `moov` at the tail (`ftyp` + `mdat` + `moov`)
  /// and returns the inclusive `(start, end)` byte range to prefetch in parallel via HTTP Range.
  /// Returns `null` for faststart M4As, non-M4A streams, or invalid total lengths.
  static (int, int)? detectTailMoovRange(
    Uint8List prefix,
    int totalBytes, {
    int maxTailBytes = defaultMaxTailMoovBytes,
  }) {
    if (totalBytes <= 64 || detectMediaType(prefix) != 'm4a') return null;
    var pos = 0;
    for (var steps = 0; steps < 16 && pos + 8 <= prefix.length; steps++) {
      var boxSize = _readU32BE(prefix, pos);
      var headerLen = 8;
      if (boxSize == 1) {
        if (pos + 16 > prefix.length) break;
        final hi = _readU32BE(prefix, pos + 8);
        final lo = _readU32BE(prefix, pos + 12);
        boxSize = hi * 0x100000000 + lo;
        headerLen = 16;
      } else if (boxSize == 0) {
        boxSize = totalBytes - pos;
      }
      if (boxSize < headerLen) break;
      if (_tagAt(prefix, pos + 4, 'moov')) return null; // Faststart
      if (_tagAt(prefix, pos + 4, 'mdat')) {
        final mdatEnd = pos + boxSize;
        if (mdatEnd > pos && mdatEnd < totalBytes) {
          final tailLen = totalBytes - mdatEnd;
          if (tailLen > 0 && tailLen <= maxTailBytes) {
            return (mdatEnd, totalBytes - 1);
          }
          return null;
        }
        return null;
      }
      if (pos + boxSize <= prefix.length) {
        pos += boxSize;
        continue;
      }
      break;
    }
    if (totalBytes > prefix.length + 1024) {
      final tailWin = defaultFallbackTailBytes < maxTailBytes
          ? defaultFallbackTailBytes
          : maxTailBytes;
      final start = totalBytes > tailWin ? totalBytes - tailWin : 0;
      return (start, totalBytes - 1);
    }
    return null;
  }
}

class TailRangePrefetch {
  TailRangePrefetch({
    required this.start,
    required this.end,
    required this.future,
  });

  final int start;
  final int end;
  final Future<Uint8List?> future;
  Uint8List? cachedData;
  bool settled = false;
}

class ValidatedAudioStream {
  ValidatedAudioStream({
    required this.sourceId,
    required this.url,
    required this.fileType,
    required this.contentType,
    required this.contentLength,
    required this.prefixChunks,
    required this.remainingStream,
    required this.cancelToken,
    required this.latencyMs,
    this.streamTtfbMs,
    this.tailRange,
  });

  final String sourceId;
  final String url;
  final String fileType;
  final String contentType;
  final int? contentLength;
  final List<Uint8List> prefixChunks;
  final Stream<Uint8List> remainingStream;
  final CancelToken cancelToken;
  final int latencyMs;
  final int? streamTtfbMs;
  final TailRangePrefetch? tailRange;

  Stream<Uint8List> combinedStream() async* {
    for (final c in prefixChunks) {
      yield c;
    }
    yield* remainingStream;
  }
}

class RaceCandidateSpec {
  const RaceCandidateSpec({
    required this.sourceId,
    required this.resolveUrl,
    this.delay = Duration.zero,
    this.platform,
  });

  final String sourceId;
  final Future<String> Function(CancelToken cancelToken) resolveUrl;
  final Duration delay;
  final String? platform;
}

typedef RaceAttemptCallback = void Function(
  String sourceId,
  String outcome, // 'success' | 'failure' | 'canceled'
  int latencyMs,
  String? error,
);

/// Bounded concurrent source racer (max 3 candidates).
/// Validates HTTP status, MIME, min byte length, and 12-byte audio magic prefix;
/// immediately cancels all losing candidates on first valid winner.
class SourceRacer {
  SourceRacer({Dio? dio, FastHttpPool? pool})
      : _dio = dio ??
            (pool ?? FastHttpPool()).createDio(
              BaseOptions(
                connectTimeout: const Duration(seconds: 5),
                receiveTimeout: const Duration(seconds: 10),
                validateStatus: (_) => true,
                headers: const {
                  'User-Agent':
                      'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
                },
              ),
            );

  final Dio _dio;

  Future<ValidatedAudioStream> race({
    required List<RaceCandidateSpec> candidates,
    String? trackInterval,
    String? platform,
    int maxConcurrency = 3,
    CancelToken? outerCancel,
    RaceAttemptCallback? onAttempt,
  }) async {
    final bounded = candidates.take(maxConcurrency).toList();
    if (bounded.isEmpty) {
      throw Exception('No eligible audio source candidates');
    }

    final winnerCompleter = Completer<ValidatedAudioStream>();
    final wakeHedged = Completer<void>();
    final tokens = <String, CancelToken>{};
    final errors = <String>[];
    var pending = bounded.length;
    var immediatePending = bounded.where((c) => c.delay == Duration.zero).length;

    void cancelLosers(String? winnerId) {
      for (final entry in tokens.entries) {
        if (entry.key != winnerId && !entry.value.isCancelled) {
          entry.value.cancel('lost race');
        }
      }
      if (!wakeHedged.isCompleted) wakeHedged.complete();
    }

    outerCancel?.whenCancel.then((_) {
      cancelLosers(null);
      if (!winnerCompleter.isCompleted) {
        winnerCompleter.completeError(Exception('Race canceled'));
      }
    });

    for (final cand in bounded) {
      final token = CancelToken();
      tokens[cand.sourceId] = token;
      final startedAt = DateTime.now().millisecondsSinceEpoch;

      unawaited(() async {
        try {
          if (cand.delay > Duration.zero) {
            await Future.any([
              Future<void>.delayed(cand.delay),
              wakeHedged.future,
            ]);
          }
          if (token.isCancelled || winnerCompleter.isCompleted) {
            onAttempt?.call(
              cand.sourceId,
              'canceled',
              DateTime.now().millisecondsSinceEpoch - startedAt,
              null,
            );
            return;
          }

          final url = await cand.resolveUrl(token);
          if (token.isCancelled || winnerCompleter.isCompleted) {
            onAttempt?.call(
              cand.sourceId,
              'canceled',
              DateTime.now().millisecondsSinceEpoch - startedAt,
              null,
            );
            return;
          }

          final candMinBytes = AudioStreamValidator.minExpectedAudioBytes(
            trackInterval,
            platform: cand.platform ?? platform,
          );
          final validated = await _openAndValidate(
            sourceId: cand.sourceId,
            url: url,
            minBytes: candMinBytes,
            cancelToken: token,
            startedAt: startedAt,
          );

          if (!winnerCompleter.isCompleted && !token.isCancelled) {
            onAttempt?.call(cand.sourceId, 'success', validated.latencyMs, null);
            cancelLosers(cand.sourceId);
            winnerCompleter.complete(validated);
          } else {
            token.cancel('lost race after open');
            onAttempt?.call(
              cand.sourceId,
              'canceled',
              DateTime.now().millisecondsSinceEpoch - startedAt,
              null,
            );
          }
        } catch (e) {
          final elapsed = DateTime.now().millisecondsSinceEpoch - startedAt;
          if (token.isCancelled || winnerCompleter.isCompleted) {
            onAttempt?.call(cand.sourceId, 'canceled', elapsed, null);
          } else {
            errors.add('${cand.sourceId}: $e');
            onAttempt?.call(cand.sourceId, 'failure', elapsed, e.toString());
          }
        } finally {
          if (cand.delay == Duration.zero) {
            immediatePending -= 1;
            if (immediatePending <= 0 && !wakeHedged.isCompleted) {
              wakeHedged.complete();
            }
          }
          pending -= 1;
          if (pending <= 0 && !winnerCompleter.isCompleted) {
            winnerCompleter.completeError(
              Exception('All ${bounded.length} sources failed: ${errors.join(" | ")}'),
            );
          }
        }
      }());
    }

    return winnerCompleter.future;
  }

  /// Directly opens and validates a single pre-resolved audio URL (used by Tier-2
  /// URL cache hits to skip multi-wave QuickJS source racing completely).
  Future<ValidatedAudioStream> openAndValidateUrl({
    required String sourceId,
    required String url,
    String? trackInterval,
    String? platform,
    CancelToken? cancelToken,
  }) {
    final token = cancelToken ?? CancelToken();
    final minBytes = AudioStreamValidator.minExpectedAudioBytes(trackInterval, platform: platform);
    return _openAndValidate(
      sourceId: sourceId,
      url: url,
      minBytes: minBytes,
      cancelToken: token,
      startedAt: DateTime.now().millisecondsSinceEpoch,
    );
  }

  Future<ValidatedAudioStream> _openAndValidate({
    required String sourceId,
    required String url,
    required int minBytes,
    required CancelToken cancelToken,
    required int startedAt,
  }) async {
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      throw Exception('Unsupported audio URL scheme');
    }

    // Use a child cancel token for this HTTP stream so local validation rejections
    // abort the socket cleanly WITHOUT marking the race candidate's outer token
    // as externally canceled (otherwise failures are misclassified as 'canceled').
    final httpCancel = CancelToken();
    cancelToken.whenCancel.then((_) {
      if (!httpCancel.isCancelled) {
        httpCancel.cancel('race canceled');
      }
    });

    final streamStartMs = DateTime.now().millisecondsSinceEpoch;
    final resp = await _dio
        .get<ResponseBody>(
          url,
          cancelToken: httpCancel,
          options: Options(responseType: ResponseType.stream),
        )
        .timeout(
          const Duration(milliseconds: 3200),
          onTimeout: () {
            if (!httpCancel.isCancelled) {
              httpCancel.cancel('audio stream open timeout');
            }
            throw TimeoutException('Audio stream open timed out');
          },
        );
    final rawTtfb = DateTime.now().millisecondsSinceEpoch - streamStartMs;
    final streamTtfbMs = rawTtfb > 0 ? rawTtfb : 1;
    final status = resp.statusCode ?? 0;
    final body = resp.data;
    final contentType = resp.headers.value('content-type') ?? 'audio/mpeg';
    final contentEncoding = (resp.headers.value('content-encoding') ?? '').trim().toLowerCase();
    final rawLength = int.tryParse(resp.headers.value('content-length') ?? '');
    final contentLength = (contentEncoding.isEmpty || contentEncoding == 'identity') &&
            rawLength != null &&
            rawLength > 0
        ? rawLength
        : null;
    final acceptRanges = (resp.headers.value('accept-ranges') ?? '').trim().toLowerCase();

    if (status != 200 || body == null) {
      httpCancel.cancel('invalid status $status');
      throw Exception('HTTP $status');
    }
    if (!AudioStreamValidator.isAllowedMime(contentType)) {
      httpCancel.cancel('invalid mime $contentType');
      throw Exception('Invalid MIME: $contentType');
    }
    if (minBytes > 0 && contentLength != null && contentLength < minBytes) {
      httpCancel.cancel('audio too short ($contentLength < $minBytes)');
      throw Exception('Audio response too short for track duration ($contentLength B)');
    }

    // Read first >= 12 bytes (and enough for ftyp + mdat box headers on M4A) while retaining chunks.
    final iterator = StreamIterator<Uint8List>(body.stream);
    final prefixChunks = <Uint8List>[];
    final prefixBuf = BytesBuilder(copy: false);
    try {
      while (prefixBuf.length < 12) {
        if (cancelToken.isCancelled) throw Exception('Canceled');
        final hasNext = await iterator.moveNext().timeout(const Duration(milliseconds: 4500));
        if (!hasNext) break;
        final chunk = iterator.current;
        if (chunk.isEmpty) continue;
        prefixChunks.add(chunk);
        prefixBuf.add(chunk);
      }
      var prefixBytes = prefixBuf.toBytes();
      final fileType = AudioStreamValidator.detectMediaType(prefixBytes);
      if (fileType == null) {
        await iterator.cancel();
        httpCancel.cancel('unrecognized audio magic bytes');
        throw Exception('Unrecognized media prefix');
      }

      // For M4A with known Content-Length, ensure we have read past ftyp (+ small leading boxes)
      // to see the mdat header so we can compute the exact tail-moov Range offset.
      TailRangePrefetch? tailRange;
      if (fileType == 'm4a' && contentLength != null && acceptRanges != 'none') {
        while (prefixBytes.length < 64 && prefixBytes.length < contentLength) {
          if (cancelToken.isCancelled) throw Exception('Canceled');
          final hasNext = await iterator.moveNext().timeout(const Duration(milliseconds: 4500));
          if (!hasNext) break;
          final chunk = iterator.current;
          if (chunk.isEmpty) continue;
          prefixChunks.add(chunk);
          prefixBuf.add(chunk);
          prefixBytes = prefixBuf.toBytes();
        }
        final tailSpec = AudioStreamValidator.detectTailMoovRange(prefixBytes, contentLength);
        if (tailSpec != null) {
          final (tailStart, tailEnd) = tailSpec;
          final tailFuture = _fetchTailMoovRange(url, tailStart, tailEnd, httpCancel);
          tailRange = TailRangePrefetch(start: tailStart, end: tailEnd, future: tailFuture);
          unawaited(
            tailFuture.then((data) {
              tailRange!.cachedData = data;
              tailRange.settled = true;
            }, onError: (_) {
              tailRange!.cachedData = null;
              tailRange.settled = true;
            }),
          );
        }
      }

      // Lazily pump remaining chunks only once subscribed, and tear down immediately on cancel.
      final controller = StreamController<Uint8List>();
      var pumpStarted = false;
      var iterClosed = false;
      var completedNormally = false;

      Future<void> closeIterator() async {
        if (iterClosed) return;
        iterClosed = true;
        try {
          await iterator.cancel();
        } catch (_) {}
        if (!controller.isClosed) {
          try {
            await controller.close();
          } catch (_) {}
        }
      }

      httpCancel.whenCancel.then((_) {
        unawaited(closeIterator());
      });

      controller.onListen = () {
        if (pumpStarted) return;
        pumpStarted = true;
        unawaited(() async {
          try {
            while (!iterClosed && !controller.isClosed && await iterator.moveNext()) {
              if (iterClosed || controller.isClosed) {
                await closeIterator();
                return;
              }
              controller.add(iterator.current);
            }
            if (!iterClosed && !httpCancel.isCancelled) {
              completedNormally = true;
            }
            await closeIterator();
          } catch (err, st) {
            if (!controller.isClosed) {
              controller.addError(err, st);
            }
            await closeIterator();
          }
        }());
      };
      controller.onCancel = () {
        if (!completedNormally && !httpCancel.isCancelled) {
          httpCancel.cancel('stream consumer canceled');
        }
        return closeIterator();
      };

      final latency = DateTime.now().millisecondsSinceEpoch - startedAt;
      return ValidatedAudioStream(
        sourceId: sourceId,
        url: url,
        fileType: fileType,
        contentType: contentType,
        contentLength: contentLength,
        prefixChunks: prefixChunks,
        remainingStream: controller.stream,
        cancelToken: httpCancel,
        latencyMs: latency,
        streamTtfbMs: streamTtfbMs,
        tailRange: tailRange,
      );
    } catch (e) {
      try {
        await iterator.cancel();
      } catch (_) {}
      if (!httpCancel.isCancelled) {
        httpCancel.cancel('validation failed');
      }
      rethrow;
    }
  }

  Future<Uint8List?> _fetchTailMoovRange(
    String url,
    int start,
    int end,
    CancelToken parentCancel,
  ) async {
    final expectedLen = end - start + 1;
    if (expectedLen <= 0 || expectedLen > AudioStreamValidator.defaultMaxTailMoovBytes) {
      return null;
    }
    final rangeCancel = CancelToken();
    parentCancel.whenCancel.then((_) {
      if (!rangeCancel.isCancelled) rangeCancel.cancel('parent canceled');
    });
    try {
      final resp = await _dio
          .get<ResponseBody>(
            url,
            cancelToken: rangeCancel,
            options: Options(
              responseType: ResponseType.stream,
              headers: {'Range': 'bytes=$start-$end'},
            ),
          )
          .timeout(const Duration(seconds: 4));
      if (resp.statusCode != 206 || resp.data == null) {
        if (!rangeCancel.isCancelled) rangeCancel.cancel('non-206 range response');
        return null;
      }
      final contentRange = resp.headers.value('content-range') ?? '';
      if (contentRange.isNotEmpty && !contentRange.startsWith('bytes $start-')) {
        if (!rangeCancel.isCancelled) rangeCancel.cancel('unexpected content-range');
        return null;
      }
      final builder = BytesBuilder(copy: false);
      await for (final chunk in resp.data!.stream.timeout(const Duration(seconds: 4))) {
        if (chunk.isEmpty) continue;
        builder.add(chunk);
        if (builder.length > expectedLen + 64) {
          if (!rangeCancel.isCancelled) rangeCancel.cancel('range overflow');
          return null;
        }
      }
      final bytes = builder.takeBytes();
      if (bytes.length != expectedLen) return null;
      return bytes;
    } catch (_) {
      return null;
    }
  }
}
