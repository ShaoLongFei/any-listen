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
    final contentLength = int.tryParse(resp.headers.value('content-length') ?? '');

    if (status != 200 || body == null) {
      httpCancel.cancel('invalid status $status');
      throw Exception('HTTP $status');
    }
    if (!AudioStreamValidator.isAllowedMime(contentType)) {
      httpCancel.cancel('invalid mime $contentType');
      throw Exception('Invalid MIME: $contentType');
    }
    if (minBytes > 0 && contentLength != null && contentLength > 0 && contentLength < minBytes) {
      httpCancel.cancel('audio too short ($contentLength < $minBytes)');
      throw Exception('Audio response too short for track duration ($contentLength B)');
    }

    // Read first >= 12 bytes for magic header validation while retaining chunks for downstream cache writer.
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
      final prefixBytes = prefixBuf.takeBytes();
      final fileType = AudioStreamValidator.detectMediaType(prefixBytes);
      if (fileType == null) {
        await iterator.cancel();
        httpCancel.cancel('unrecognized audio magic bytes');
        throw Exception('Unrecognized media prefix');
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
}
