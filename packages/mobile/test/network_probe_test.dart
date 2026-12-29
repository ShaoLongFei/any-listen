import 'dart:async';
import 'dart:io';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/fast_http_client.dart';
import 'package:any_listen_mobile/core/net/network_probe.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/prefetch_scheduler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/settings/settings_screen.dart';
import 'package:any_listen_mobile/theme/skin_registry.dart';
import 'package:any_listen_mobile/theme/skin_theme_builder.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  group('NetworkProbeService scoring & hysteresis', () {
    test('piecewise throughput curve matches spec breakpoints', () {
      int scoreForKbps(double kbPerSec) {
        final probe = NetworkProbeService(useNativeChannel: false);
        addTearDown(probe.dispose);
        // 1 second duration, bytes = kbPerSec * 1024 (ensure >= 32 KiB by scaling duration)
        const durationMs = 2000;
        final bytes = (kbPerSec * 1024 * 2).round();
        probe.recordDownloadMetrics(
          AudioDownloadMetrics(
            bytes: bytes,
            durationMs: durationMs,
            completed: true,
            success: true,
          ),
        );
        return probe.snapshot.score;
      }

      expect(scoreForKbps(20), 10);
      expect(scoreForKbps(40), 10);
      expect(scoreForKbps(120), 35);
      expect(scoreForKbps(350), 60);
      expect(scoreForKbps(1024), 82);
      expect(scoreForKbps(2560), 100);
      expect(scoreForKbps(5000), 100);
      // Midpoint between 40 (10) and 120 (35) is 80 KB/s -> ~23
      expect(scoreForKbps(80), inInclusiveRange(22, 23));
    });

    test('piecewise RTT curve matches spec breakpoints', () async {
      Future<int> scoreForRtt(int rttMs) async {
        final probe = NetworkProbeService(
          useNativeChannel: false,
          activeProbeRunner: () async => rttMs,
        );
        addTearDown(probe.dispose);
        await probe.probeNow(force: true);
        return probe.snapshot.score;
      }

      expect(await scoreForRtt(30), 100);
      expect(await scoreForRtt(60), 100);
      expect(await scoreForRtt(150), 80);
      expect(await scoreForRtt(350), 55);
      expect(await scoreForRtt(800), 25);
      expect(await scoreForRtt(1500), 5);
      expect(await scoreForRtt(3000), 5);
    });

    test('combines 70% throughput + 30% RTT and applies failure penalty with recovery reset', () async {
      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async => 60, // RTT score = 100
      );
      addTearDown(probe.dispose);

      // 120 KB/s -> throughputScore = 35; ttfbMs = 60 -> rttScore = 100
      // Composite = round(0.7 * 35 + 0.3 * 100) = round(24.5 + 30) = 55
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 240 * 1024,
          durationMs: 2000,
          ttfbMs: 60,
          completed: true,
          success: true,
        ),
      );
      expect(probe.snapshot.score, 55);
      expect(probe.snapshot.tier, NetworkQualityTier.fair);

      // 2 consecutive failures -> -30 penalty -> 25 (poor)
      probe.recordFailure();
      expect(probe.snapshot.consecutiveFailures, 1);
      expect(probe.snapshot.score, 40);
      probe.recordFailure();
      expect(probe.snapshot.consecutiveFailures, 2);
      expect(probe.snapshot.score, 25);
      expect(probe.snapshot.tier, NetworkQualityTier.poor);

      // Cap penalty at 4 failures (-60) and clamp score to 0
      probe.recordFailure();
      probe.recordFailure();
      probe.recordFailure();
      expect(probe.snapshot.consecutiveFailures, 5);
      expect(probe.snapshot.score, 0);

      // Successful active probe resets consecutiveFailures back to 0
      await probe.probeNow(force: true);
      expect(probe.snapshot.consecutiveFailures, 0);
      expect(probe.snapshot.score, 55);
    });

    test('enforces +5 upgrade hysteresis across poor/fair/good/excellent boundaries', () async {
      int nextRtt = 800; // score 25 -> poor
      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async => nextRtt,
      );
      addTearDown(probe.dispose);

      await probe.probeNow(force: true);
      expect(probe.snapshot.tier, NetworkQualityTier.poor);

      // Move score into 35..39 zone (between 350ms=55 and 800ms=25 -> ~620ms gives score ~37)
      // Since EWMA averages rtt, push multiple samples to converge cleanly
      nextRtt = 620;
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, inInclusiveRange(35, 39));
      expect(probe.snapshot.tier, NetworkQualityTier.poor); // hysteresis holds poor

      // Push RTT down so score >= 40 -> upgrades to fair
      nextRtt = 500; // score ~45
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, greaterThanOrEqualTo(40));
      expect(probe.snapshot.tier, NetworkQualityTier.fair);

      // Push score into 60..64 zone -> stays fair (requires >= 65)
      nextRtt = 300; // between 150(80) and 350(55) -> 55 + 25*(50/200) = 61.25 -> 61
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, inInclusiveRange(60, 64));
      expect(probe.snapshot.tier, NetworkQualityTier.fair);

      // Push score >= 65 -> upgrades to good
      nextRtt = 220; // score ~71
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, greaterThanOrEqualTo(65));
      expect(probe.snapshot.tier, NetworkQualityTier.good);

      // Push score into 82..86 zone -> stays good (requires >= 87)
      nextRtt = 132; // between 60(100) and 150(80) -> 80 + 20*(18/90) = 84
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, inInclusiveRange(82, 86));
      expect(probe.snapshot.tier, NetworkQualityTier.good);

      // Push score >= 87 -> upgrades to excellent
      nextRtt = 90; // score ~93
      for (var i = 0; i < 12; i++) {
        await probe.probeNow(force: true);
      }
      expect(probe.snapshot.score, greaterThanOrEqualTo(87));
      expect(probe.snapshot.tier, NetworkQualityTier.excellent);
    });

    test('NetworkPolicy table and resolveEffectiveQuality cover all 5 tiers', () {
      final offline = NetworkPolicy.forTier(NetworkQualityTier.offline);
      expect(offline.maxConcurrentAudio, 0);
      expect(offline.maxConcurrentAssets, 0);
      expect(offline.queuePrefetchLookahead, 0);
      expect(offline.maxAutoQuality, isNull);
      expect(
        offline.resolveEffectiveQuality('flac', autoDowngradeEnabled: true),
        'flac',
      );

      final poor = NetworkPolicy.forTier(NetworkQualityTier.poor);
      expect(poor.maxConcurrentAudio, 1);
      expect(poor.maxConcurrentAssets, 1);
      expect(poor.queuePrefetchLookahead, 3);
      expect(poor.maxAutoQuality, '128k');
      expect(poor.resolveEffectiveQuality('flac', autoDowngradeEnabled: true), '128k');
      expect(poor.resolveEffectiveQuality('320k', autoDowngradeEnabled: true), '128k');
      expect(poor.resolveEffectiveQuality('128k', autoDowngradeEnabled: true), '128k');
      expect(poor.resolveEffectiveQuality('flac', autoDowngradeEnabled: false), 'flac');

      final fair = NetworkPolicy.forTier(NetworkQualityTier.fair);
      expect(fair.maxConcurrentAudio, 2);
      expect(fair.maxConcurrentAssets, 2);
      expect(fair.queuePrefetchLookahead, 6);
      expect(fair.maxAutoQuality, '320k');
      expect(fair.resolveEffectiveQuality('flac24bit', autoDowngradeEnabled: true), '320k');
      expect(fair.resolveEffectiveQuality('flac', autoDowngradeEnabled: true), '320k');
      expect(fair.resolveEffectiveQuality('320k', autoDowngradeEnabled: true), '320k');
      expect(fair.resolveEffectiveQuality('128k', autoDowngradeEnabled: true), '128k');
      expect(fair.resolveEffectiveQuality('flac', autoDowngradeEnabled: false), 'flac');

      final good = NetworkPolicy.forTier(NetworkQualityTier.good);
      expect(good.maxConcurrentAudio, 4);
      expect(good.maxConcurrentAssets, 3);
      expect(good.queuePrefetchLookahead, 12);
      expect(good.maxAutoQuality, isNull);
      expect(good.resolveEffectiveQuality('flac24bit', autoDowngradeEnabled: true), 'flac24bit');

      final excellent = NetworkPolicy.forTier(NetworkQualityTier.excellent);
      expect(excellent.maxConcurrentAudio, 5);
      expect(excellent.maxConcurrentAssets, 4);
      expect(excellent.queuePrefetchLookahead, 15);
      expect(excellent.maxAutoQuality, isNull);
    });
  });

  group('NetworkProbeService transport switching, guards & cooldown', () {
    test('duplicate native wifi events do not reset EWMA or connections; wifi->cellular resets and probes', () async {
      final dnsCache = FastDnsCache(
        lookupFn: (host) async => [InternetAddress('1.2.3.4')],
      );
      final httpPool = FastHttpPool(dnsCache: dnsCache);
      final dio = httpPool.createDio(BaseOptions(baseUrl: 'https://example.com'));
      final initialAdapter = dio.httpClientAdapter;
      addTearDown(httpPool.close);

      await dnsCache.lookup('music.163.com');
      expect(dnsCache.cachedHostCount, 1);

      var probeCalls = 0;
      final probe = NetworkProbeService(
        httpPool: httpPool,
        useNativeChannel: false,
        activeProbeRunner: () async {
          probeCalls++;
          return 120;
        },
      );
      addTearDown(probe.dispose);

      // Establish wifi + real throughput sample
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 512 * 1024,
          durationMs: 1000,
          ttfbMs: 80,
          completed: true,
          success: true,
        ),
      );
      final savedThroughput = probe.snapshot.throughputBps;
      expect(savedThroughput, isNotNull);
      final probeCallsBeforeDup = probeCalls;

      // Duplicate wifi capability event (e.g. RSSI fluctuation) -> MUST NOT reset EWMA or connections
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await Future<void>.delayed(Duration.zero);
      expect(probe.snapshot.throughputBps, savedThroughput);
      expect(dnsCache.cachedHostCount, 1);
      expect(identical(dio.httpClientAdapter, initialAdapter), isTrue);
      expect(probeCalls, probeCallsBeforeDup);

      // Distinct wifi -> cellular switch -> resets EWMA, clears DNS, swaps Dio adapter, triggers probe
      probe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      expect(probe.snapshot.transport, NetworkTransport.cellular);
      expect(probe.snapshot.isMetered, isTrue);
      expect(probe.snapshot.throughputBps, isNull);
      expect(dnsCache.cachedHostCount, 0);
      expect(identical(dio.httpClientAdapter, initialAdapter), isFalse);

      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(probeCalls, probeCallsBeforeDup + 1);
      expect(probe.snapshot.rttMs, 120);
    });

    test('canceled download does not penalize score; tiny download skips throughput but keeps ttfbMs', () {
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);

      // Seed high throughput
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 1024 * 1024,
          durationMs: 1000,
          ttfbMs: 70,
          completed: true,
          success: true,
        ),
      );
      final seededThroughput = probe.snapshot.throughputBps;
      final seededScore = probe.snapshot.score;

      // Canceled download (user skipped track) -> zero failure penalty
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 16 * 1024,
          durationMs: 200,
          ttfbMs: 70,
          completed: false,
          success: false,
          canceled: true,
        ),
      );
      expect(probe.snapshot.consecutiveFailures, 0);
      expect(probe.snapshot.score, seededScore);

      // Tiny download (< 32 KiB) -> ignores throughput, preserves ttfbMs update
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 8 * 1024,
          durationMs: 100,
          ttfbMs: 300,
          completed: true,
          success: true,
        ),
      );
      expect(probe.snapshot.throughputBps, seededThroughput);
      expect(probe.snapshot.rttMs, greaterThan(70));

      // Instant burst (< 50 ms) -> ignores throughput
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 128 * 1024,
          durationMs: 10,
          completed: true,
          success: true,
        ),
      );
      expect(probe.snapshot.throughputBps, seededThroughput);
    });

    test('active probe enforces 15s cooldown and single-flight deduplication', () async {
      var now = 100000;
      var invocations = 0;
      final completer = Completer<int?>();

      final probe = NetworkProbeService(
        useNativeChannel: false,
        nowMs: () => now,
        activeProbeRunner: () async {
          invocations++;
          if (invocations == 1) {
            return completer.future;
          }
          return 90;
        },
      );
      addTearDown(probe.dispose);

      // Two concurrent calls share single in-flight future
      final f1 = probe.probeNow();
      final f2 = probe.probeNow();
      expect(invocations, 1);
      completer.complete(110);
      final results = await Future.wait([f1, f2]);
      expect(results[0].rttMs, 110);
      expect(results[1].rttMs, 110);

      // Within 15s cooldown -> force: false skips
      now += 5000;
      await probe.probeNow(force: false);
      expect(invocations, 1);

      // force: true bypasses cooldown
      await probe.probeNow(force: true);
      expect(invocations, 2);
      expect(probe.snapshot.rttMs, isNotNull);

      // After 15s cooldown -> force: false runs again
      now += 16000;
      await probe.probeNow(force: false);
      expect(invocations, 3);
    });
  });

  group('NetworkProbeService native channel & VPN-safe offline semantics', () {
    const methodChannel = MethodChannel('com.anylisten.android/network');

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(methodChannel, null);
    });

    test('offline payload sets score=0 and tier=offline; VPN other payload stays online', () {
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);

      probe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });
      expect(probe.snapshot.transport, NetworkTransport.offline);
      expect(probe.snapshot.tier, NetworkQualityTier.offline);
      expect(probe.snapshot.score, 0);

      // VPN-only transport (other + hasInternet=true) must NOT be classified as offline
      probe.applyNativeStatus({
        'transport': 'other',
        'isMetered': false,
        'hasInternet': true,
      });
      expect(probe.snapshot.transport, NetworkTransport.other);
      expect(probe.snapshot.tier, isNot(NetworkQualityTier.offline));
      expect(probe.snapshot.score, greaterThan(0));
    });

    test('start() reads initial transport from MethodChannel and degrades safely when unregistered', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(methodChannel, (call) async {
        if (call.method == 'getStatus') {
          return {
            'transport': 'cellular',
            'isMetered': true,
            'hasInternet': true,
            'linkDownstreamKbps': 12000,
          };
        }
        return null;
      });

      final probe = NetworkProbeService(
        useNativeChannel: true,
        activeProbeRunner: () async => 100,
      );
      addTearDown(probe.dispose);

      await probe.start();
      expect(probe.snapshot.transport, NetworkTransport.cellular);
      expect(probe.snapshot.isMetered, isTrue);

      // Unregister handler -> second service must degrade safely without throwing
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(methodChannel, null);

      final fallbackProbe = NetworkProbeService(
        useNativeChannel: true,
        activeProbeRunner: () async => 100,
      );
      addTearDown(fallbackProbe.dispose);

      await fallbackProbe.start();
      expect(fallbackProbe.snapshot.transport, NetworkTransport.unknown);
    });
  });

  group('AudioCacheProxy passive download speed & SourceRacer streamTtfbMs', () {
    test('128 KiB download updates throughputBps and uses streamTtfbMs instead of latencyMs', () async {
      final tmpDir = Directory.systemTemp.createTempSync('net_probe_cache_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);

      final proxy = AudioCacheProxy(
        cacheDirPath: tmpDir.path,
        onDownloadMeasured: probe.recordDownloadMetrics,
      );
      addTearDown(proxy.dispose);

      // 128 KiB MP3 stream delivered over ~100ms
      final header = Uint8List.fromList([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
      final chunk = Uint8List(16 * 1024);
      Stream<Uint8List> slowBody() async* {
        for (var i = 0; i < 8; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 15));
          yield chunk;
        }
      }

      final validated = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/test.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: header.length + 8 * chunk.length,
        prefixChunks: [header],
        remainingStream: slowBody(),
        cancelToken: CancelToken(),
        latencyMs: 1800, // Includes QuickJS + API resolution delay
        streamTtfbMs: 75, // Pure CDN HTTP TTFB
      );

      final key = AudioCacheProxy.cacheKey('t1', '320k');
      await proxy.startCachingStream(key, validated);
      await proxy.waitForDownload(key);

      expect(probe.snapshot.throughputBps, isNotNull);
      expect(probe.snapshot.throughputBps!, greaterThan(0));
      expect(probe.snapshot.lastSource, ProbeSampleSource.audioDownload);
      // Must use pure CDN streamTtfbMs (75ms), NOT latencyMs (1800ms)
      expect(probe.snapshot.rttMs, 75);

      // Tiny 8 KiB download must NOT overwrite throughputBps
      final prevThroughput = probe.snapshot.throughputBps;
      final tinyValidated = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/tiny.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 8 * 1024,
        prefixChunks: [header],
        remainingStream: Stream<Uint8List>.value(Uint8List(8 * 1024 - header.length)),
        cancelToken: CancelToken(),
        latencyMs: 500,
        streamTtfbMs: 90,
      );
      final tinyKey = AudioCacheProxy.cacheKey('t_tiny', '128k');
      await proxy.startCachingStream(tinyKey, tinyValidated);
      await proxy.waitForDownload(tinyKey);

      expect(probe.snapshot.throughputBps, prevThroughput);
    });

    test('canceled stream does not penalize score while real stream error increments failures', () async {
      final tmpDir = Directory.systemTemp.createTempSync('net_probe_err_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);

      final proxy = AudioCacheProxy(
        cacheDirPath: tmpDir.path,
        onDownloadMeasured: probe.recordDownloadMetrics,
      );
      addTearDown(proxy.dispose);

      final header = Uint8List.fromList([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);

      // 1) User-canceled stream -> consecutiveFailures remains 0
      final cancelToken = CancelToken();
      final canceledStream = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/cancel.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 256 * 1024,
        prefixChunks: [header],
        remainingStream: () async* {
          cancelToken.cancel('user skipped track');
          throw Exception('canceled');
          // ignore: dead_code
          yield Uint8List(0);
        }(),
        cancelToken: cancelToken,
        latencyMs: 300,
        streamTtfbMs: 80,
      );
      final cancelKey = AudioCacheProxy.cacheKey('t_cancel', '320k');
      await proxy.startCachingStream(cancelKey, canceledStream);
      try {
        await proxy.waitForDownload(cancelKey);
      } catch (_) {}
      expect(probe.snapshot.consecutiveFailures, 0);

      // 2) Real network error (not canceled) -> consecutiveFailures increments to 1
      final errorStream = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/fail.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 256 * 1024,
        prefixChunks: [header],
        remainingStream: Stream<Uint8List>.error(const SocketException('Connection reset')),
        cancelToken: CancelToken(),
        latencyMs: 300,
        streamTtfbMs: 80,
      );
      final errKey = AudioCacheProxy.cacheKey('t_err', '320k');
      await proxy.startCachingStream(errKey, errorStream);
      try {
        await proxy.waitForDownload(errKey);
      } catch (_) {}
      expect(probe.snapshot.consecutiveFailures, 1);
    });
  });

  group('PrefetchScheduler dynamic concurrency & TrackResolver adaptive strategies', () {
    test('PrefetchScheduler.updateConcurrency pumps on scale-up and caps on scale-down', () async {
      final started = <String>[];
      final completers = <String, Completer<void>>{};
      final scheduler = PrefetchScheduler(
        maxConcurrentAudio: 0,
        maxConcurrentAssets: 0,
        prefetchAudio: (track) async {
          started.add(track.id);
          final c = Completer<void>();
          completers[track.id] = c;
          await c.future;
        },
      );
      addTearDown(scheduler.dispose);

      MusicTrack mk(String id) => MusicTrack(
            id: id,
            name: 'Track $id',
            singer: 'Artist',
            source: 'kg',
            musicId: id,
          );

      scheduler.claim('queue', [mk('q1'), mk('q2'), mk('q3'), mk('q4')]);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(scheduler.activeAudioCount, 0);
      expect(started, isEmpty);

      // Scale up to 2 -> immediately launches 2
      scheduler.updateConcurrency(maxConcurrentAudio: 2, maxConcurrentAssets: 2);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(scheduler.maxConcurrentAudio, 2);
      expect(scheduler.maxConcurrentAssets, 2);
      expect(scheduler.activeAudioCount, 2);
      expect(started, ['q1', 'q2']);

      // Scale down to 1 -> completing 1 of 2 does NOT launch a 3rd while 1 is still active
      scheduler.updateConcurrency(maxConcurrentAudio: 1);
      expect(scheduler.maxConcurrentAudio, 1);
      completers['q1']!.complete();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(scheduler.activeAudioCount, 1);
      expect(started, ['q1', 'q2']);

      // Complete 2nd -> now launches 1 more (q3)
      completers['q2']!.complete();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      expect(scheduler.activeAudioCount, 1);
      expect(started, ['q1', 'q2', 'q3']);

      completers['q3']!.complete();
      await Future<void>.delayed(const Duration(milliseconds: 10));
      completers['q4']?.complete();
    });

    test('TrackResolver syncs concurrency, downgrades quality on weak net, honors cache-first, offline fast-fail, and upgrades 128k cache on recovery', () async {
      final prevOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      addTearDown(() => HttpOverrides.global = prevOverrides);

      final tmpDir = Directory.systemTemp.createTempSync('net_probe_resolver_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      db.setSetting('preferred_quality', 'flac');

      // Local HTTP server serving valid FLAC/MP3 payloads by requested quality query param
      final requestedQualities = <String>[];
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((req) async {
        final q = req.uri.queryParameters['q'] ?? '128k';
        requestedQualities.add(q);
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.set(
          HttpHeaders.contentTypeHeader,
          q == 'flac' ? 'audio/flac' : 'audio/mpeg',
        );
        final payload = Uint8List(64 * 1024);
        if (q == 'flac') {
          // 'fLaC' magic header
          payload[0] = 0x66;
          payload[1] = 0x4C;
          payload[2] = 0x61;
          payload[3] = 0x43;
        } else {
          // 'ID3' magic header
          payload[0] = 0x49;
          payload[1] = 0x44;
          payload[2] = 0x33;
        }
        req.response.contentLength = payload.length;
        req.response.add(payload);
        await req.response.close();
      });

      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async => 90,
      );
      addTearDown(probe.dispose);

      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final sourcePool = _FakeLxSourcePool(
        urlBuilder: (track, quality) => 'http://127.0.0.1:${server.port}/audio?id=${track.id}&q=$quality',
      );
      final resolver = TrackResolver(
        db: db,
        catalog: CatalogEngine(bundleCode: ''),
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: proxy,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      // Initial good tier -> 4 audio / 3 assets, flac preserved
      expect(resolver.scheduler.maxConcurrentAudio, 4);
      expect(resolver.scheduler.maxConcurrentAssets, 3);
      expect(resolver.autoQualityDowngradeEnabled, isTrue);
      expect(resolver.effectiveNetworkQuality(), 'flac');

      // Drive probe to poor (< 35 score) -> 1 audio / 1 asset, flac downgraded to 128k
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 40 * 1024,
          durationMs: 1000, // 40 KB/s -> score 10 (poor)
          completed: true,
          success: true,
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(probe.snapshot.tier, NetworkQualityTier.poor);
      expect(resolver.scheduler.maxConcurrentAudio, 1);
      expect(resolver.scheduler.maxConcurrentAssets, 1);
      expect(resolver.effectiveNetworkQuality(), '128k');

      // Disabling auto_quality_downgrade keeps flac even on poor network
      db.setSetting(TrackResolver.autoQualityDowngradeSettingKey, 'false');
      expect(resolver.autoQualityDowngradeEnabled, isFalse);
      expect(resolver.effectiveNetworkQuality(), 'flac');
      db.setSetting(TrackResolver.autoQualityDowngradeSettingKey, 'true');
      expect(resolver.effectiveNetworkQuality(), '128k');

      // Prefetch track A while on poor network -> fetches 128k into cache
      const trackA = MusicTrack(
        id: 'track_a',
        name: 'Song A',
        singer: 'Singer',
        source: 'kg',
        musicId: 'a',
      );
      await resolver.prefetchTrack(trackA);
      expect(
        proxy.getCompleteFile(AudioCacheProxy.cacheKey(trackA.id, '128k')),
        isNotNull,
      );
      expect(
        proxy.getCompleteFile(AudioCacheProxy.cacheKey(trackA.id, 'flac')),
        isNull,
      );

      // Recover to excellent (>= 87 score) -> 5 audio / 4 assets, effective quality returns to flac
      for (var i = 0; i < 12; i++) {
        probe.recordDownloadMetrics(
          const AudioDownloadMetrics(
            bytes: 3 * 1024 * 1024,
            durationMs: 1000, // 3 MB/s -> score 100
            completed: true,
            success: true,
          ),
        );
      }
      await Future<void>.delayed(Duration.zero);
      expect(probe.snapshot.tier, NetworkQualityTier.excellent);
      expect(resolver.scheduler.maxConcurrentAudio, 5);
      expect(resolver.scheduler.maxConcurrentAssets, 4);
      expect(resolver.effectiveNetworkQuality(), 'flac');

      // While only 128k is cached, resolveForPlayback still plays cached 128k instantly (fromCache: true)
      final instant128 = await resolver.resolveForPlayback(trackA);
      expect(instant128.fromCache, isTrue);
      expect(instant128.quality, '128k');

      // Prefetching track A now upgrades local cache from 128k to flac!
      await resolver.prefetchTrack(trackA);
      expect(
        proxy.getCompleteFile(AudioCacheProxy.cacheKey(trackA.id, 'flac')),
        isNotNull,
      );

      // Drop to offline -> concurrency = 0
      probe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });
      await Future<void>.delayed(Duration.zero);
      expect(probe.snapshot.tier, NetworkQualityTier.offline);
      expect(resolver.scheduler.maxConcurrentAudio, 0);
      expect(resolver.scheduler.maxConcurrentAssets, 0);

      // Cache-first anti-goal: already-cached flac still plays directly when offline!
      final cachedFlac = await resolver.resolveForPlayback(trackA);
      expect(cachedFlac.fromCache, isTrue);
      expect(cachedFlac.quality, 'flac');

      // Offline fast-fail: uncached track B throws SocketException WITHOUT poisoning negative cache
      const trackB = MusicTrack(
        id: 'track_b',
        name: 'Song B',
        singer: 'Singer',
        source: 'kg',
        musicId: 'b',
      );
      await expectLater(
        resolver.resolveForPlayback(trackB),
        throwsA(isA<SocketException>()),
      );
      expect(resolver.isRecentlyUnplayable(trackB.id), isFalse);
    });
  });

  group('SettingsScreen adaptive quality & live network probe UI', () {
    testWidgets('shows live network status, toggles auto_quality_downgrade, and triggers manual probe',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('net_probe_settings_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      var manualProbeCalls = 0;
      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async {
          manualProbeCalls++;
          return 85;
        },
      );
      addTearDown(probe.dispose);
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });

      final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(cacheProxy.dispose);
      final catalog = CatalogEngine(bundleCode: '');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      final roamEngine = RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog));
      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: handler,
        roamEngine: roamEngine,
        networkProbe: probe,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: SkinThemeBuilder.buildTheme(SkinRegistry.resolve(null)),
            home: const SettingsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 1) Switch is visible and defaulted ON
      expect(find.text('弱网自动降音质'), findsOneWidget);
      final switchFinder = find.byType(Switch);
      expect(switchFinder, findsOneWidget);
      expect(tester.widget<Switch>(switchFinder).value, isTrue);

      // 2) Live network status line shows Wi-Fi / 良好 / 75分
      expect(find.textContaining('Wi-Fi'), findsOneWidget);
      expect(find.textContaining('良好'), findsOneWidget);
      expect(find.textContaining('75分'), findsOneWidget);

      // 3) Live update when network drops to poor
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 40 * 1024,
          durationMs: 1000,
          completed: true,
          success: true,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('弱网'), findsWidgets);

      // 4) Toggling switch persists auto_quality_downgrade = 'false' in SQLite
      await tester.tap(switchFinder);
      await tester.pumpAndSettle();
      expect(db.getSetting(TrackResolver.autoQualityDowngradeSettingKey), 'false');
      expect(tester.widget<Switch>(switchFinder).value, isFalse);

      // 5) Manual probe button triggers probeNow(force: true) and displays fresh RTT
      final probeBtn = find.byTooltip('立即测速');
      expect(probeBtn, findsOneWidget);
      await tester.tap(probeBtn);
      await tester.pumpAndSettle();
      expect(manualProbeCalls, 1);
      expect(probe.snapshot.rttMs, 85);
    });
  });

  group('Final review regression tests (Critical #1-#2, Important #1-#4, #7)', () {
    test('Critical #1: transport switch drops doomed in-flight probe and ignores pre-switch download abort', () async {
      var now = 10000;
      var probeCalls = 0;
      final oldProbeCompleter = Completer<int?>();

      final probe = NetworkProbeService(
        useNativeChannel: false,
        nowMs: () => now,
        activeProbeRunner: () async {
          probeCalls++;
          if (probeCalls == 1) {
            return oldProbeCompleter.future;
          }
          return 70; // New wifi probe RTT
        },
      );
      addTearDown(probe.dispose);

      // Start on cellular with an active probe in flight
      probe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      final oldProbeFuture = probe.probeNow(force: true);
      expect(probeCalls, 1);

      // Download started at t=10050 on cellular
      final preSwitchDownloadStart = now + 50;
      now += 100;

      // Switch cellular -> wifi while old probe is still pending
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });

      // Must start a BRAND-NEW wifi probe instead of joining the doomed cellular probe
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(probeCalls, 2);
      expect(probe.snapshot.transport, NetworkTransport.wifi);
      expect(probe.snapshot.rttMs, 70);
      expect(probe.snapshot.consecutiveFailures, 0);

      // Old cellular probe now fails late -> MUST be ignored (no failure penalty on wifi)
      oldProbeCompleter.complete(null);
      await oldProbeFuture;
      expect(probe.snapshot.consecutiveFailures, 0);
      expect(probe.snapshot.rttMs, 70);

      // Old cellular download aborted by resetConnections() -> MUST be ignored
      probe.recordDownloadMetrics(
        AudioDownloadMetrics(
          bytes: 64 * 1024,
          durationMs: 200,
          completed: false,
          success: false,
          canceled: false,
          startedAtMs: preSwitchDownloadStart,
        ),
      );
      expect(probe.snapshot.consecutiveFailures, 0);
      expect(probe.snapshot.tier, NetworkQualityTier.excellent);
    });

    test('Critical #2: silent stream close on cancel or truncation never commits partial cache or emits success', () async {
      final tmpDir = Directory.systemTemp.createTempSync('net_probe_trunc_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final emitted = <AudioDownloadMetrics>[];
      final proxy = AudioCacheProxy(
        cacheDirPath: tmpDir.path,
        onDownloadMeasured: emitted.add,
      );
      addTearDown(proxy.dispose);

      final header = Uint8List.fromList([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);

      // Case A: SourceRacer-style silent close when cancelToken is canceled mid-download
      final cancelToken = CancelToken();
      final silentCancelStream = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/silent_cancel.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 128 * 1024,
        prefixChunks: [header],
        remainingStream: () async* {
          yield Uint8List(32 * 1024);
          cancelToken.cancel('user skipped');
          // Closes cleanly without throwing (exact SourceRacer closeIterator behavior)
        }(),
        cancelToken: cancelToken,
        latencyMs: 200,
        streamTtfbMs: 50,
      );
      final cancelKey = AudioCacheProxy.cacheKey('silent_cancel', '320k');
      await proxy.startCachingStream(cancelKey, silentCancelStream);
      try {
        await proxy.waitForDownload(cancelKey);
      } catch (_) {}

      expect(proxy.getCompleteFile(cancelKey), isNull);
      expect(emitted, hasLength(1));
      expect(emitted.single.success, isFalse);
      expect(emitted.single.canceled, isTrue);

      // Case B: Uncanceled stream truncated short of expected contentLength
      emitted.clear();
      final truncatedStream = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/truncated.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 128 * 1024,
        prefixChunks: [header],
        remainingStream: Stream<Uint8List>.value(Uint8List(32 * 1024)),
        cancelToken: CancelToken(),
        latencyMs: 200,
        streamTtfbMs: 50,
      );
      final truncKey = AudioCacheProxy.cacheKey('trunc_track', '320k');
      await proxy.startCachingStream(truncKey, truncatedStream);
      try {
        await proxy.waitForDownload(truncKey);
      } catch (_) {}

      expect(proxy.getCompleteFile(truncKey), isNull);
      expect(emitted, hasLength(1));
      expect(emitted.single.success, isFalse);
      expect(emitted.single.canceled, isFalse);
    });

    test('Important #1: mid-stream sampling emits tail delta on completion instead of double-counting cumulative bytes', () async {
      final tmpDir = Directory.systemTemp.createTempSync('net_probe_midstream_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final emitted = <AudioDownloadMetrics>[];
      final proxy = AudioCacheProxy(
        cacheDirPath: tmpDir.path,
        onDownloadMeasured: emitted.add,
      );
      addTearDown(proxy.dispose);

      final header = Uint8List.fromList([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
      final burstChunk = Uint8List(320 * 1024); // >= 256 KiB
      final tailChunk = Uint8List(64 * 1024);
      final totalLen = header.length + burstChunk.length + tailChunk.length;

      final stream = ValidatedAudioStream(
        sourceId: 's1',
        url: 'https://cdn.example/midstream.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: totalLen,
        prefixChunks: [header],
        remainingStream: () async* {
          await Future<void>.delayed(const Duration(milliseconds: 1550));
          yield burstChunk; // Triggers first mid-stream sample (>= 256 KiB & >= 1500 ms)
          await Future<void>.delayed(const Duration(milliseconds: 100));
          yield tailChunk; // Final tail delta should be ~64 KiB, NOT ~384 KiB!
        }(),
        cancelToken: CancelToken(),
        latencyMs: 300,
        streamTtfbMs: 65,
      );

      final key = AudioCacheProxy.cacheKey('midstream_track', '320k');
      await proxy.startCachingStream(key, stream);
      await proxy.waitForDownload(key);

      expect(emitted.length, greaterThanOrEqualTo(2));
      expect(emitted.first.completed, isFalse);
      expect(emitted.first.bytes, greaterThanOrEqualTo(256 * 1024));
      expect(emitted.last.completed, isTrue);
      expect(emitted.last.ttfbMs, 65);
      // Completion metric must emit tail delta (64 KiB), NOT cumulative total (384 KiB)
      expect(emitted.last.bytes, lessThan(100 * 1024));
      expect(emitted.last.bytes, greaterThanOrEqualTo(64 * 1024));
    });

    test('Important #2, #3, #4, #7: 320k->flac upgrade skips 128k, hasInstantCache honors higher tiers, resolveForPlayback downgrades uncached poor track, and offline->good expands queue lookahead', () async {
      final prevOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      addTearDown(() => HttpOverrides.global = prevOverrides);

      final tmpDir = Directory.systemTemp.createTempSync('net_probe_review_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      db.setSetting('preferred_quality', 'flac');

      final requested = <String>[];
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((req) async {
        final id = req.uri.queryParameters['id'] ?? '';
        final q = req.uri.queryParameters['q'] ?? '128k';
        requested.add('$id:$q');
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.set(
          HttpHeaders.contentTypeHeader,
          q == 'flac' ? 'audio/flac' : 'audio/mpeg',
        );
        final payload = Uint8List(64 * 1024);
        if (q == 'flac') {
          payload[0] = 0x66;
          payload[1] = 0x4C;
          payload[2] = 0x61;
          payload[3] = 0x43;
        } else {
          payload[0] = 0x49;
          payload[1] = 0x44;
          payload[2] = 0x33;
        }
        req.response.contentLength = payload.length;
        req.response.add(payload);
        await req.response.close();
      });

      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async => 90,
      );
      addTearDown(probe.dispose);

      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final sourcePool = _FakeLxSourcePool(
        urlBuilder: (track, quality) =>
            'http://127.0.0.1:${server.port}/audio?id=${track.id}&q=$quality',
      );
      final resolver = TrackResolver(
        db: db,
        catalog: CatalogEngine(bundleCode: ''),
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: proxy,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      MusicTrack mk(String id) => MusicTrack(
            id: id,
            name: 'Song $id',
            singer: 'Artist',
            source: 'kg',
            musicId: id,
          );

      // Important #7: uncached track on poor network actually resolves 128k via HTTP
      probe.recordDownloadMetrics(
        const AudioDownloadMetrics(
          bytes: 40 * 1024,
          durationMs: 1000, // poor
          completed: true,
          success: true,
        ),
      );
      final tPoor = mk('t_poor');
      final poorRes = await resolver.resolveForPlayback(tPoor);
      expect(poorRes.quality, '128k');
      expect(requested, contains('t_poor:128k'));
      expect(requested, isNot(contains('t_poor:flac')));

      // Important #2: cache track at 320k, recover to excellent, upgrade to flac -> must NOT request 128k
      final tUpgrade = mk('t_up');
      await resolver.resolveForPlayback(tUpgrade, desiredQuality: '320k');
      await proxy.waitForDownload(AudioCacheProxy.cacheKey(tUpgrade.id, '320k'));
      requested.clear();

      for (var i = 0; i < 12; i++) {
        probe.recordDownloadMetrics(
          const AudioDownloadMetrics(
            bytes: 3 * 1024 * 1024,
            durationMs: 1000,
            completed: true,
            success: true,
          ),
        );
      }
      await resolver.prefetchTrack(tUpgrade);
      expect(requested, contains('t_up:flac'));
      expect(requested, isNot(contains('t_up:128k')));

      // Important #3: flac is now cached on tUpgrade -> hasInstantCache with desiredQuality '128k' must be true!
      expect(resolver.hasInstantCache(tUpgrade, desiredQuality: '128k'), isTrue);

      // Important #4: offline prefetchUpcoming followed by recovery to good expands & launches queue prefetch
      probe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });
      await Future<void>.delayed(Duration.zero);
      final queue = [mk('q0'), mk('q1'), mk('q2'), mk('q3'), mk('q4'), mk('q5')];
      requested.clear();
      resolver.prefetchUpcoming(queue, 0);
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(requested, isEmpty); // Offline -> 0 prefetches

      // Recover offline -> wifi (good, lookahead=12, concurrency=4) -> queue automatically launches!
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await Future<void>.delayed(const Duration(milliseconds: 250));
      expect(requested.any((r) => r.startsWith('q1:')), isTrue);
      expect(requested.any((r) => r.startsWith('q4:')), isTrue);
    });
  });
}

class _FakeLxSourcePool extends LxSourcePool {
  _FakeLxSourcePool({required this.urlBuilder})
      : super(loadAsset: (_) async => '');

  final String Function(MusicTrack track, String quality) urlBuilder;

  @override
  Future<void> init({
    List<String>? onlySourceIds,
    Duration perSourceInitTimeout = const Duration(milliseconds: 2500),
  }) async {}

  @override
  Future<void> waitUntilPlayable(
    String platform, {
    int minReadyCount = 2,
    Duration maxWait = const Duration(milliseconds: 1200),
  }) async {}

  @override
  List<String> eligibleSourcesFor(String platform, String quality) => const ['fake_src'];

  @override
  String resolveSupportedQuality(String sourceId, String platform, String desiredQuality) =>
      desiredQuality;

  @override
  Future<String> getMusicUrl({
    required String sourceId,
    required MusicTrack track,
    required String quality,
    Duration timeout = const Duration(seconds: 12),
  }) async {
    return urlBuilder(track, quality);
  }
}
