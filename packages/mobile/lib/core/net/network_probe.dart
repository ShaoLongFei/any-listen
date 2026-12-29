import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/services.dart';

import '../models/music_models.dart';
import 'fast_http_client.dart';

enum NetworkTransport {
  wifi,
  cellular,
  ethernet,
  other,
  offline,
  unknown,
}

enum NetworkQualityTier {
  offline,
  poor,
  fair,
  good,
  excellent,
}

enum ProbeSampleSource {
  initial,
  nativeEvent,
  activeProbe,
  audioDownload,
  requestFailure,
}

class AudioDownloadMetrics {
  const AudioDownloadMetrics({
    required this.bytes,
    required this.durationMs,
    this.ttfbMs,
    required this.completed,
    required this.success,
    this.canceled = false,
    this.startedAtMs,
  });

  final int bytes;
  final int durationMs;
  final int? ttfbMs;
  final bool completed;
  final bool success;
  final bool canceled;
  final int? startedAtMs;
}

class NetworkPolicy {
  const NetworkPolicy({
    required this.tier,
    required this.maxConcurrentAudio,
    required this.maxConcurrentAssets,
    required this.queuePrefetchLookahead,
    required this.maxAutoQuality,
  });

  final NetworkQualityTier tier;
  final int maxConcurrentAudio;
  final int maxConcurrentAssets;
  final int queuePrefetchLookahead;
  final String? maxAutoQuality;

  factory NetworkPolicy.forTier(NetworkQualityTier tier) {
    switch (tier) {
      case NetworkQualityTier.offline:
        return const NetworkPolicy(
          tier: NetworkQualityTier.offline,
          maxConcurrentAudio: 0,
          maxConcurrentAssets: 0,
          queuePrefetchLookahead: 0,
          maxAutoQuality: null,
        );
      case NetworkQualityTier.poor:
        return const NetworkPolicy(
          tier: NetworkQualityTier.poor,
          maxConcurrentAudio: 1,
          maxConcurrentAssets: 1,
          queuePrefetchLookahead: 3,
          maxAutoQuality: '128k',
        );
      case NetworkQualityTier.fair:
        return const NetworkPolicy(
          tier: NetworkQualityTier.fair,
          maxConcurrentAudio: 2,
          maxConcurrentAssets: 2,
          queuePrefetchLookahead: 6,
          maxAutoQuality: '320k',
        );
      case NetworkQualityTier.good:
        return const NetworkPolicy(
          tier: NetworkQualityTier.good,
          maxConcurrentAudio: 4,
          maxConcurrentAssets: 3,
          queuePrefetchLookahead: 12,
          maxAutoQuality: null,
        );
      case NetworkQualityTier.excellent:
        return const NetworkPolicy(
          tier: NetworkQualityTier.excellent,
          maxConcurrentAudio: 5,
          maxConcurrentAssets: 4,
          queuePrefetchLookahead: 15,
          maxAutoQuality: null,
        );
    }
  }

  /// Caps [preferredQuality] to [maxAutoQuality] when [autoDowngradeEnabled] is true.
  /// Never upgrades a user's lower preference (e.g. '128k' stays '128k' on 'fair').
  String resolveEffectiveQuality(
    String preferredQuality, {
    required bool autoDowngradeEnabled,
  }) {
    if (!autoDowngradeEnabled || maxAutoQuality == null) {
      return preferredQuality;
    }
    final prefIdx = kQualityOrder.indexOf(preferredQuality);
    final capIdx = kQualityOrder.indexOf(maxAutoQuality!);
    if (prefIdx < 0 || capIdx < 0) {
      return preferredQuality;
    }
    return prefIdx <= capIdx ? preferredQuality : maxAutoQuality!;
  }
}

class NetworkProbeSnapshot {
  const NetworkProbeSnapshot({
    required this.transport,
    required this.isMetered,
    required this.score,
    required this.tier,
    required this.rttMs,
    required this.throughputBps,
    required this.consecutiveFailures,
    required this.sampleCount,
    required this.updatedAtMs,
    required this.lastSource,
  });

  final NetworkTransport transport;
  final bool isMetered;
  final int score;
  final NetworkQualityTier tier;
  final int? rttMs;
  final double? throughputBps;
  final int consecutiveFailures;
  final int sampleCount;
  final int updatedAtMs;
  final ProbeSampleSource lastSource;

  NetworkPolicy get policy => NetworkPolicy.forTier(tier);

  String get transportLabel {
    switch (transport) {
      case NetworkTransport.wifi:
        return 'Wi-Fi';
      case NetworkTransport.cellular:
        return '移动网络';
      case NetworkTransport.ethernet:
        return '有线网络';
      case NetworkTransport.offline:
        return '无网络';
      case NetworkTransport.other:
        return '网络';
      case NetworkTransport.unknown:
        return '检测中';
    }
  }

  String get tierLabel {
    switch (tier) {
      case NetworkQualityTier.offline:
        return '离线';
      case NetworkQualityTier.poor:
        return '弱网';
      case NetworkQualityTier.fair:
        return '一般';
      case NetworkQualityTier.good:
        return '良好';
      case NetworkQualityTier.excellent:
        return '极佳';
    }
  }

  String get throughputLabel {
    final bps = throughputBps;
    if (bps == null || bps <= 0) return '--';
    if (bps >= 1024 * 1024) {
      return '${(bps / (1024 * 1024)).toStringAsFixed(1)} MB/s';
    }
    return '${(bps / 1024).round()} KB/s';
  }
}

/// Unified mobile network quality prober combining:
/// 1. Android native `ConnectivityManager` transport events
/// 2. Passive song download throughput & pure CDN TTFB metrics
/// 3. Throttled lightweight active `HEAD` RTT probes
class NetworkProbeService {
  NetworkProbeService({
    FastHttpPool? httpPool,
    List<String>? probeUrls,
    Future<int?> Function()? activeProbeRunner,
    void Function(String level, String message)? onLog,
    this.useNativeChannel = true,
    int Function()? nowMs,
  })  : _httpPool = httpPool,
        _probeUrls = probeUrls ?? _defaultProbeUrls,
        _activeProbeRunner = activeProbeRunner,
        _onLog = onLog,
        _nowMs = nowMs ?? (() => DateTime.now().millisecondsSinceEpoch) {
    final now = _nowMs();
    _snapshot = NetworkProbeSnapshot(
      transport: NetworkTransport.unknown,
      isMetered: false,
      score: 75,
      tier: NetworkQualityTier.good,
      rttMs: null,
      throughputBps: null,
      consecutiveFailures: 0,
      sampleCount: 0,
      updatedAtMs: now,
      lastSource: ProbeSampleSource.initial,
    );
  }

  static const MethodChannel _methodChannel = MethodChannel(
    'com.anylisten.android/network',
  );
  static const EventChannel _eventChannel = EventChannel(
    'com.anylisten.android/network_events',
  );

  static const List<String> _defaultProbeUrls = [
    'http://www2.kugou.kugou.com/',
    'https://music.163.com/',
  ];

  static const int _minThroughputBytes = 32 * 1024;
  static const int _minThroughputDurationMs = 50;
  static const int _probeCooldownMs = 15 * 1000;
  static const Duration _probeTimeout = Duration(seconds: 3);
  static const double _ewmaAlphaSteady = 0.35;
  static const double _ewmaAlphaPostSwitch = 0.55;

  final FastHttpPool? _httpPool;
  final List<String> _probeUrls;
  final Future<int?> Function()? _activeProbeRunner;
  final void Function(String level, String message)? _onLog;
  final bool useNativeChannel;
  final int Function() _nowMs;

  final StreamController<NetworkProbeSnapshot> _controller =
      StreamController<NetworkProbeSnapshot>.broadcast();

  late NetworkProbeSnapshot _snapshot;
  double? _ewmaRttMs;
  double? _ewmaThroughputBps;
  bool _fastConvergeNextThroughput = false;
  bool _fastConvergeNextRtt = false;
  int _transportEpoch = 0;
  int _lastTransportSwitchMs = 0;
  int _lastActiveProbeMs = 0;
  bool _started = false;
  bool _disposed = false;
  bool? _lastNativeHasInternet;
  Future<NetworkProbeSnapshot>? _inFlightProbe;
  StreamSubscription<dynamic>? _nativeEventSub;

  NetworkProbeSnapshot get snapshot => _snapshot;
  NetworkPolicy get currentPolicy => _snapshot.policy;
  Stream<NetworkProbeSnapshot> get stream => _controller.stream;

  /// Non-blocking startup: reads initial Android network status, subscribes to
  /// transport change events, and fires one initial active RTT probe.
  Future<void> start() async {
    if (_started || _disposed) return;
    _started = true;

    if (useNativeChannel) {
      try {
        final raw = await _methodChannel.invokeMethod<dynamic>('getStatus');
        if (raw is Map) {
          applyNativeStatus(raw);
        }
      } on MissingPluginException {
        // Safe no-op on non-Android hosts and unit tests
      } on PlatformException catch (e) {
        _log('warn', 'getStatus failed: ${e.message}');
      } catch (_) {}

      if (_disposed) return;

      try {
        _nativeEventSub = _eventChannel.receiveBroadcastStream().listen(
          (event) {
            if (event is Map) {
              applyNativeStatus(event);
            }
          },
          onError: (_) {},
        );
      } on MissingPluginException {
        // Safe no-op on non-Android hosts and unit tests
      } catch (_) {}
    }

    if (!_disposed && _snapshot.transport != NetworkTransport.offline) {
      unawaited(probeNow(force: false));
    }
  }

  /// Processes a native ConnectivityManager status payload:
  /// `{transport, isMetered, hasInternet, linkDownstreamKbps}`.
  void applyNativeStatus(Map<dynamic, dynamic> raw) {
    if (_disposed) return;

    final transport = _parseTransport(raw['transport']?.toString());
    final isMetered = raw['isMetered'] == true;
    final hasInternet = raw['hasInternet'] == true;

    // Deduplicate identical native events (e.g. Android RSSI onCapabilitiesChanged bursts)
    if (transport == _snapshot.transport &&
        isMetered == _snapshot.isMetered &&
        _lastNativeHasInternet == hasInternet) {
      return;
    }

    final prevTransport = _snapshot.transport;
    final isTransportSwitch =
        prevTransport != NetworkTransport.unknown && prevTransport != transport;
    _lastNativeHasInternet = hasInternet;

    if (isTransportSwitch) {
      _transportEpoch++;
      _lastTransportSwitchMs = _nowMs();
      _inFlightProbe = null;
      _lastActiveProbeMs = 0;
      _ewmaThroughputBps = null;
      _ewmaRttMs = null;
      _fastConvergeNextThroughput = true;
      _fastConvergeNextRtt = true;
      _httpPool?.resetConnections();

      final priorScore = _priorScoreFor(transport);
      final nextTier = _tierDirect(transport, priorScore);
      _emit(
        NetworkProbeSnapshot(
          transport: transport,
          isMetered: isMetered,
          score: priorScore,
          tier: nextTier,
          rttMs: null,
          throughputBps: null,
          consecutiveFailures: 0,
          sampleCount: _snapshot.sampleCount,
          updatedAtMs: _nowMs(),
          lastSource: ProbeSampleSource.nativeEvent,
        ),
      );

      if (transport != NetworkTransport.offline) {
        unawaited(probeNow(force: true));
      }
      return;
    }

    // Initial detection from unknown, or only isMetered/hasInternet changed
    final hasSamples = _ewmaThroughputBps != null || _ewmaRttMs != null;
    final nextScore = transport == NetworkTransport.offline
        ? 0
        : (hasSamples
            ? _computeCompositeScore(
                transport: transport,
                throughputBps: _ewmaThroughputBps,
                rttMs: _ewmaRttMs,
                consecutiveFailures: _snapshot.consecutiveFailures,
              )
            : _priorScoreFor(transport));
    final nextTier = prevTransport == NetworkTransport.unknown ||
            transport == NetworkTransport.offline
        ? _tierDirect(transport, nextScore)
        : _tierWithHysteresis(
            currentTier: _snapshot.tier,
            transport: transport,
            score: nextScore,
          );

    _emit(
      NetworkProbeSnapshot(
        transport: transport,
        isMetered: isMetered,
        score: nextScore,
        tier: nextTier,
        rttMs: _ewmaRttMs?.round(),
        throughputBps: _ewmaThroughputBps,
        consecutiveFailures: _snapshot.consecutiveFailures,
        sampleCount: _snapshot.sampleCount,
        updatedAtMs: _nowMs(),
        lastSource: ProbeSampleSource.nativeEvent,
      ),
    );
  }

  /// Records passive download measurements from `AudioCacheProxy`.
  void recordDownloadMetrics(AudioDownloadMetrics metrics) {
    if (_disposed) return;

    // Ignore downloads initiated before the most recent transport switch so forced
    // teardown of old-interface sockets never penalizes or pollutes the new network.
    if (metrics.startedAtMs != null &&
        _lastTransportSwitchMs > 0 &&
        metrics.startedAtMs! < _lastTransportSwitchMs) {
      return;
    }

    // User-canceled streams (e.g. skipped track) must never penalize network quality.
    if (metrics.canceled) {
      return;
    }

    if (!metrics.success) {
      recordFailure(source: ProbeSampleSource.audioDownload);
      return;
    }

    var updatedMetric = false;

    if (metrics.bytes >= _minThroughputBytes &&
        metrics.durationMs >= _minThroughputDurationMs) {
      final sampleBps = (metrics.bytes * 1000.0) / metrics.durationMs;
      final alpha =
          _fastConvergeNextThroughput ? _ewmaAlphaPostSwitch : _ewmaAlphaSteady;
      _ewmaThroughputBps = _ewmaThroughputBps == null
          ? sampleBps
          : (alpha * sampleBps + (1.0 - alpha) * _ewmaThroughputBps!);
      _fastConvergeNextThroughput = false;
      updatedMetric = true;
    }

    final ttfb = metrics.ttfbMs;
    if (ttfb != null && ttfb > 0) {
      final sampleRtt = ttfb.toDouble();
      final alpha =
          _fastConvergeNextRtt ? _ewmaAlphaPostSwitch : _ewmaAlphaSteady;
      _ewmaRttMs = _ewmaRttMs == null
          ? sampleRtt
          : (alpha * sampleRtt + (1.0 - alpha) * _ewmaRttMs!);
      _fastConvergeNextRtt = false;
      updatedMetric = true;
    }

    if (!updatedMetric && _snapshot.consecutiveFailures == 0) {
      return;
    }

    final nextScore = _computeCompositeScore(
      transport: _snapshot.transport,
      throughputBps: _ewmaThroughputBps,
      rttMs: _ewmaRttMs,
      consecutiveFailures: 0,
    );
    final nextTier = _tierWithHysteresis(
      currentTier: _snapshot.tier,
      transport: _snapshot.transport,
      score: nextScore,
    );

    _emit(
      NetworkProbeSnapshot(
        transport: _snapshot.transport,
        isMetered: _snapshot.isMetered,
        score: nextScore,
        tier: nextTier,
        rttMs: _ewmaRttMs?.round(),
        throughputBps: _ewmaThroughputBps,
        consecutiveFailures: 0,
        sampleCount: _snapshot.sampleCount + 1,
        updatedAtMs: _nowMs(),
        lastSource: ProbeSampleSource.audioDownload,
      ),
    );
  }

  /// Records a real transport-level failure (never for user cancels or 403/404).
  void recordFailure({
    ProbeSampleSource source = ProbeSampleSource.requestFailure,
  }) {
    if (_disposed) return;

    final nextFailures = _snapshot.consecutiveFailures + 1;
    final nextScore = _computeCompositeScore(
      transport: _snapshot.transport,
      throughputBps: _ewmaThroughputBps,
      rttMs: _ewmaRttMs,
      consecutiveFailures: nextFailures,
    );
    final nextTier = _tierWithHysteresis(
      currentTier: _snapshot.tier,
      transport: _snapshot.transport,
      score: nextScore,
    );

    _emit(
      NetworkProbeSnapshot(
        transport: _snapshot.transport,
        isMetered: _snapshot.isMetered,
        score: nextScore,
        tier: nextTier,
        rttMs: _ewmaRttMs?.round(),
        throughputBps: _ewmaThroughputBps,
        consecutiveFailures: nextFailures,
        sampleCount: _snapshot.sampleCount + 1,
        updatedAtMs: _nowMs(),
        lastSource: source,
      ),
    );
  }

  /// Triggers an active lightweight `HEAD` RTT probe (single-flight, 15s cooldown).
  Future<NetworkProbeSnapshot> probeNow({bool force = false}) {
    if (_disposed) return Future.value(_snapshot);

    if (_snapshot.transport == NetworkTransport.offline) {
      return Future.value(_snapshot);
    }

    final existing = _inFlightProbe;
    if (existing != null) {
      return existing;
    }

    final now = _nowMs();
    if (!force &&
        _lastActiveProbeMs > 0 &&
        now - _lastActiveProbeMs < _probeCooldownMs) {
      return Future.value(_snapshot);
    }

    final epoch = _transportEpoch;
    late final Future<NetworkProbeSnapshot> fut;
    fut = _runActiveProbe(epoch).whenComplete(() {
      if (identical(_inFlightProbe, fut)) {
        _inFlightProbe = null;
      }
    });
    _inFlightProbe = fut;
    return fut;
  }

  /// Runs a non-forced active probe if the latest snapshot is older than [maxAge].
  Future<NetworkProbeSnapshot> probeIfStale({
    Duration maxAge = const Duration(minutes: 2),
  }) {
    if (_disposed) return Future.value(_snapshot);
    final ageMs = _nowMs() - _snapshot.updatedAtMs;
    if (ageMs < maxAge.inMilliseconds) {
      return Future.value(_snapshot);
    }
    return probeNow(force: false);
  }

  Future<NetworkProbeSnapshot> _runActiveProbe(int epoch) async {
    try {
      final rtt = _activeProbeRunner != null
          ? await _activeProbeRunner()
          : await _defaultHeadProbe();

      if (_disposed || epoch != _transportEpoch) return _snapshot;
      _lastActiveProbeMs = _nowMs();

      if (_snapshot.transport == NetworkTransport.offline) {
        return _snapshot;
      }

      if (rtt == null || rtt <= 0) {
        recordFailure(source: ProbeSampleSource.activeProbe);
        return _snapshot;
      }

      final alpha =
          _fastConvergeNextRtt ? _ewmaAlphaPostSwitch : _ewmaAlphaSteady;
      _ewmaRttMs = _ewmaRttMs == null
          ? rtt.toDouble()
          : (alpha * rtt + (1.0 - alpha) * _ewmaRttMs!);
      _fastConvergeNextRtt = false;

      final nextScore = _computeCompositeScore(
        transport: _snapshot.transport,
        throughputBps: _ewmaThroughputBps,
        rttMs: _ewmaRttMs,
        consecutiveFailures: 0,
      );
      final nextTier = _tierWithHysteresis(
        currentTier: _snapshot.tier,
        transport: _snapshot.transport,
        score: nextScore,
      );

      _emit(
        NetworkProbeSnapshot(
          transport: _snapshot.transport,
          isMetered: _snapshot.isMetered,
          score: nextScore,
          tier: nextTier,
          rttMs: _ewmaRttMs?.round(),
          throughputBps: _ewmaThroughputBps,
          consecutiveFailures: 0,
          sampleCount: _snapshot.sampleCount + 1,
          updatedAtMs: _nowMs(),
          lastSource: ProbeSampleSource.activeProbe,
        ),
      );
      return _snapshot;
    } catch (_) {
      if (!_disposed &&
          epoch == _transportEpoch &&
          _snapshot.transport != NetworkTransport.offline) {
        _lastActiveProbeMs = _nowMs();
        recordFailure(source: ProbeSampleSource.activeProbe);
      }
      return _snapshot;
    }
  }

  Future<int?> _defaultHeadProbe() async {
    if (_probeUrls.isEmpty) return null;
    final ownClient = _httpPool == null ? HttpClient() : null;
    final client = _httpPool?.sharedHttpClient ?? ownClient!;
    final completer = Completer<int?>();
    var remaining = _probeUrls.length;

    for (final rawUrl in _probeUrls) {
      unawaited(() async {
        final started = _nowMs();
        HttpClientRequest? req;
        try {
          req = await client
              .openUrl('HEAD', Uri.parse(rawUrl))
              .timeout(_probeTimeout);
          req.followRedirects = false;
          req.headers.set(HttpHeaders.connectionHeader, 'keep-alive');
          final resp = await req.close().timeout(
            _probeTimeout,
            onTimeout: () {
              try {
                req?.abort();
              } catch (_) {}
              throw TimeoutException('Probe response timeout');
            },
          );
          final elapsed = math.max(1, _nowMs() - started);
          // Drain response with bounded timeout so the Keep-Alive socket returns cleanly
          unawaited(
            resp
                .drain<void>()
                .timeout(const Duration(seconds: 2))
                .catchError((_) {}),
          );
          if (!completer.isCompleted) {
            completer.complete(elapsed);
          }
        } catch (_) {
          // Individual endpoint failure
        } finally {
          remaining--;
          if (remaining <= 0 && !completer.isCompleted) {
            completer.complete(null);
          }
        }
      }());
    }

    try {
      return await completer.future.timeout(_probeTimeout, onTimeout: () => null);
    } finally {
      ownClient?.close(force: true);
    }
  }

  void _emit(NetworkProbeSnapshot next) {
    final prevTier = _snapshot.tier;
    final prevTransport = _snapshot.transport;
    _snapshot = next;
    if (prevTier != next.tier || prevTransport != next.transport) {
      _log(
        'info',
        'network ${next.transport.name} tier=${next.tier.name} score=${next.score}'
        '${next.rttMs != null ? ' rtt=${next.rttMs}ms' : ''}'
        '${next.throughputBps != null ? ' speed=${next.throughputLabel}' : ''}'
        ' (${next.lastSource.name})',
      );
    }
    if (!_controller.isClosed) {
      _controller.add(next);
    }
  }

  void _log(String level, String message) {
    try {
      _onLog?.call(level, '[net-probe] $message');
    } catch (_) {}
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    unawaited(_nativeEventSub?.cancel());
    _nativeEventSub = null;
    if (!_controller.isClosed) {
      unawaited(_controller.close());
    }
  }

  static NetworkTransport _parseTransport(String? raw) {
    switch (raw) {
      case 'wifi':
        return NetworkTransport.wifi;
      case 'cellular':
        return NetworkTransport.cellular;
      case 'ethernet':
        return NetworkTransport.ethernet;
      case 'offline':
        return NetworkTransport.offline;
      case 'other':
        return NetworkTransport.other;
      default:
        return NetworkTransport.unknown;
    }
  }

  static int _priorScoreFor(NetworkTransport transport) {
    switch (transport) {
      case NetworkTransport.offline:
        return 0;
      case NetworkTransport.cellular:
      case NetworkTransport.other:
        return 60;
      case NetworkTransport.wifi:
      case NetworkTransport.ethernet:
      case NetworkTransport.unknown:
        return 75;
    }
  }

  static int _computeCompositeScore({
    required NetworkTransport transport,
    required double? throughputBps,
    required double? rttMs,
    required int consecutiveFailures,
  }) {
    if (transport == NetworkTransport.offline) return 0;

    double base;
    if (throughputBps != null && rttMs != null) {
      base = 0.70 * _scoreThroughput(throughputBps) + 0.30 * _scoreRtt(rttMs);
    } else if (throughputBps != null) {
      base = _scoreThroughput(throughputBps);
    } else if (rttMs != null) {
      base = _scoreRtt(rttMs);
    } else {
      base = _priorScoreFor(transport).toDouble();
    }

    final penalty = 15 * math.min(consecutiveFailures, 4);
    return (base.round() - penalty).clamp(0, 100).toInt();
  }

  static double _scoreThroughput(double bytesPerSec) {
    final kbPerSec = bytesPerSec / 1024.0;
    return _piecewiseLinear(kbPerSec, const [
      (40.0, 10.0),
      (120.0, 35.0),
      (350.0, 60.0),
      (1024.0, 82.0),
      (2560.0, 100.0),
    ]);
  }

  static double _scoreRtt(double rttMs) {
    return _piecewiseLinear(rttMs, const [
      (60.0, 100.0),
      (150.0, 80.0),
      (350.0, 55.0),
      (800.0, 25.0),
      (1500.0, 5.0),
    ]);
  }

  static double _piecewiseLinear(double x, List<(double, double)> points) {
    if (x <= points.first.$1) return points.first.$2;
    if (x >= points.last.$1) return points.last.$2;
    for (var i = 0; i < points.length - 1; i++) {
      final (x0, y0) = points[i];
      final (x1, y1) = points[i + 1];
      if (x >= x0 && x <= x1) {
        final t = (x - x0) / (x1 - x0);
        return y0 + t * (y1 - y0);
      }
    }
    return points.last.$2;
  }

  static NetworkQualityTier _tierDirect(NetworkTransport transport, int score) {
    if (transport == NetworkTransport.offline) {
      return NetworkQualityTier.offline;
    }
    if (score < 35) return NetworkQualityTier.poor;
    if (score < 60) return NetworkQualityTier.fair;
    if (score < 82) return NetworkQualityTier.good;
    return NetworkQualityTier.excellent;
  }

  static NetworkQualityTier _tierWithHysteresis({
    required NetworkQualityTier currentTier,
    required NetworkTransport transport,
    required int score,
  }) {
    if (transport == NetworkTransport.offline) {
      return NetworkQualityTier.offline;
    }
    if (currentTier == NetworkQualityTier.offline) {
      return _tierDirect(transport, score);
    }

    final raw = _tierDirect(transport, score);
    if (raw.index <= currentTier.index) {
      // Same tier or downgrade: apply immediately
      return raw;
    }

    // Step-up hysteresis: require +5 margin above each boundary
    var tier = currentTier;
    if (tier == NetworkQualityTier.poor && score >= 40) {
      tier = NetworkQualityTier.fair;
    }
    if (tier == NetworkQualityTier.fair && score >= 65) {
      tier = NetworkQualityTier.good;
    }
    if (tier == NetworkQualityTier.good && score >= 87) {
      tier = NetworkQualityTier.excellent;
    }
    return tier;
  }
}
