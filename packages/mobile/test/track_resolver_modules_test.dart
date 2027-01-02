import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/net/network_probe.dart';
import 'package:koda_mobile/core/player/cross_platform_track_matcher.dart';
import 'package:koda_mobile/core/player/play_url_cache.dart';
import 'package:koda_mobile/core/player/track_stream_racer.dart';
import 'package:koda_mobile/core/player/track_warmup_coordinator.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

class _StubCatalogEngine extends CatalogEngine {
  _StubCatalogEngine({this.searchResults = const {}}) : super(bundleCode: '');

  final Map<String, List<MusicTrack>> searchResults;
  final List<String> searchedPlatforms = [];

  @override
  Future<List<MusicTrack>> searchMusic({
    required String source,
    required String query,
    int page = 1,
    int limit = 20,
  }) async {
    searchedPlatforms.add(source);
    return searchResults[source] ?? const [];
  }
}

class _StubSourcePool extends LxSourcePool {
  _StubSourcePool({
    List<String>? sources,
    this.urlHandler,
  })  : _sources = sources ?? const ['s1'],
        super(loadAsset: (_) async => '');

  final List<String> _sources;
  final Future<String> Function(String sourceId, MusicTrack track, String quality)?
      urlHandler;
  final List<String> calls = [];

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
  List<String> eligibleSourcesFor(String platform, String quality) => _sources;

  @override
  String resolveSupportedQuality(
    String sourceId,
    String platform,
    String desiredQuality,
  ) =>
      desiredQuality;

  @override
  Future<String> getMusicUrl({
    required String sourceId,
    required MusicTrack track,
    required String quality,
    Duration timeout = const Duration(seconds: 12),
  }) async {
    calls.add('$sourceId:${track.id}:$quality');
    final handler = urlHandler;
    if (handler != null) {
      return handler(sourceId, track, quality);
    }
    throw Exception('unavailable');
  }
}

MusicTrack _mkTrack(
  String id, {
  String name = 'Song',
  String singer = 'Artist',
  String source = 'wy',
  String? interval = '03:30',
  String? picUrl,
}) =>
    MusicTrack(
      id: id,
      name: name,
      singer: singer,
      source: source,
      musicId: id,
      interval: interval,
      picUrl: picUrl,
    );

void main() {
  group('PlayUrlCache', () {
    test('memory hit, SQLite fallback repopulation after clearMemory, and eviction', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final cache = PlayUrlCache(db: db);
      expect(cache.hasCachedUrl('t1', '320k'), isFalse);
      expect(cache.getCachedUrl('t1', '320k'), isNull);

      cache.saveCachedUrl('t1', '320k', 'https://cdn.example/t1.mp3', 'src_a');
      expect(cache.hasCachedUrl('t1', '320k'), isTrue);

      // Delete only from SQLite -> proves next getCachedUrl is served from memory
      db.deleteCachedMusicUrl(PlayUrlCache.cacheKey('t1', '320k'));
      final memHit = cache.getCachedUrl('t1', '320k');
      expect(memHit, isNotNull);
      expect(memHit!.url, 'https://cdn.example/t1.mp3');
      expect(memHit.sourceName, 'src_a');

      // Re-save to both memory and SQLite, clear memory, verify SQLite fallback repopulates memory
      cache.saveCachedUrl('t1', '320k', 'https://cdn.example/t1-v2.mp3', 'src_b');
      cache.clearMemory();
      expect(cache.memoryEntryCount, 0);

      final sqliteHit = cache.getCachedUrl('t1', '320k');
      expect(sqliteHit, isNotNull);
      expect(sqliteHit!.url, 'https://cdn.example/t1-v2.mp3');
      expect(sqliteHit.sourceName, 'src_b');
      expect(cache.memoryEntryCount, 1);

      // Confirm memory was repopulated by removing SQLite row and reading again
      db.deleteCachedMusicUrl(PlayUrlCache.cacheKey('t1', '320k'));
      expect(cache.getCachedUrl('t1', '320k')?.url, 'https://cdn.example/t1-v2.mp3');

      // Re-save and evict -> removes from both memory and SQLite
      cache.saveCachedUrl('t1', '320k', 'https://cdn.example/t1-v3.mp3', 'src_c');
      cache.evictCachedUrl('t1', '320k');
      expect(cache.memoryEntryCount, 0);
      expect(db.getCachedMusicUrl(PlayUrlCache.cacheKey('t1', '320k')), isNull);
      expect(cache.getCachedUrl('t1', '320k'), isNull);
    });

    test('expires entries after TTL (>10 min default) and FIFO-caps memory at 300', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      // 1. Default 10-minute TTL expiry via controllable clock on memory entry
      var now = 1000000;
      final clockCache = PlayUrlCache(db: db, nowMs: () => now);
      clockCache.saveCachedUrl('t_mem', 'flac', 'https://cdn.example/mem.flac', 'src_m');
      // Remove SQLite copy so expiry test isolates memory TTL precisely
      db.deleteCachedMusicUrl(PlayUrlCache.cacheKey('t_mem', 'flac'));
      now += PlayUrlCache.defaultUrlCacheTtlMs - 1;
      expect(clockCache.getCachedUrl('t_mem', 'flac')?.url, 'https://cdn.example/mem.flac');
      now += 1;
      expect(clockCache.getCachedUrl('t_mem', 'flac'), isNull);

      // 2. Real SQLite + memory expiry with short TTL
      final shortCache = PlayUrlCache(db: db, urlCacheTtlMs: 40);
      shortCache.saveCachedUrl('t_exp', '320k', 'https://cdn.example/exp.mp3', 'src_e');
      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(shortCache.getCachedUrl('t_exp', '320k'), isNull);

      // 3. FIFO cap at 300 memory entries
      final fifoCache = PlayUrlCache(db: db);
      for (var i = 0; i < 305; i++) {
        fifoCache.saveCachedUrl('t$i', '320k', 'https://cdn.example/$i.mp3', 's$i');
      }
      expect(fifoCache.memoryEntryCount, 300);

      // Delete SQLite backing rows so only memory-resident entries remain visible
      for (var i = 0; i < 305; i++) {
        db.deleteCachedMusicUrl(PlayUrlCache.cacheKey('t$i', '320k'));
      }
      for (var i = 0; i < 5; i++) {
        expect(fifoCache.getCachedUrl('t$i', '320k'), isNull);
      }
      expect(fifoCache.getCachedUrl('t5', '320k')?.url, 'https://cdn.example/5.mp3');
      expect(fifoCache.getCachedUrl('t304', '320k')?.url, 'https://cdn.example/304.mp3');
    });

    test('negative unplayable cache respects 5-min TTL, clearUnplayable, and FIFO cap 300', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      var now = 2000000;
      final cache = PlayUrlCache(db: db, nowMs: () => now);
      cache.markUnplayable('u1');
      expect(cache.isRecentlyUnplayable('u1'), isTrue);

      now += PlayUrlCache.defaultUnplayableTtlMs - 1;
      expect(cache.isRecentlyUnplayable('u1'), isTrue);
      now += 1;
      expect(cache.isRecentlyUnplayable('u1'), isFalse);

      cache.markUnplayable('u2');
      expect(cache.isRecentlyUnplayable('u2'), isTrue);
      cache.clearUnplayable('u2');
      expect(cache.isRecentlyUnplayable('u2'), isFalse);

      for (var i = 0; i < 305; i++) {
        cache.markUnplayable('x$i');
      }
      expect(cache.unplayableEntryCount, 300);
      for (var i = 0; i < 5; i++) {
        expect(cache.isRecentlyUnplayable('x$i'), isFalse);
      }
      expect(cache.isRecentlyUnplayable('x5'), isTrue);
      expect(cache.isRecentlyUnplayable('x304'), isTrue);
    });
  });

  group('CrossPlatformTrackMatcher', () {
    test('isSameSongCandidate handles brackets, live/cover mismatch, duration delta, and artists', () {
      final studio = _mkTrack('wy_1', name: '晴天', singer: '周杰伦', interval: '04:29');
      final remastered = _mkTrack(
        'tx_1',
        name: '晴天 (Remastered)',
        singer: '周杰伦',
        source: 'tx',
        interval: '04:32',
      );
      final featured = _mkTrack(
        'kw_1',
        name: '晴天 (feat. 梁静茹)',
        singer: '周杰伦、梁静茹',
        source: 'kw',
        interval: '04:35',
      );
      final live = _mkTrack(
        'kg_1',
        name: '晴天 (Live)',
        singer: '周杰伦',
        source: 'kg',
        interval: '04:30',
      );
      final liveBracket = _mkTrack(
        'tx_2',
        name: '晴天 [Live]',
        singer: '周杰伦',
        source: 'tx',
        interval: '04:31',
      );
      final cover = _mkTrack(
        'kg_2',
        name: '晴天 (翻唱)',
        singer: '周杰伦',
        source: 'kg',
        interval: '04:29',
      );
      final coverEn = _mkTrack(
        'tx_3',
        name: '晴天 (Cover)',
        singer: '周杰伦',
        source: 'tx',
        interval: '04:29',
      );
      final badDuration = _mkTrack(
        'tx_4',
        name: '晴天',
        singer: '周杰伦',
        source: 'tx',
        interval: '04:45', // +16s > ±10s threshold
      );
      final badArtist = _mkTrack(
        'tx_5',
        name: '晴天',
        singer: '林俊杰',
        source: 'tx',
        interval: '04:29',
      );
      final alive = _mkTrack('wy_2', name: 'Alive', singer: 'Sia', interval: '04:23');
      final aliveMatch = _mkTrack(
        'tx_6',
        name: 'Alive (Remastered)',
        singer: 'Sia',
        source: 'tx',
        interval: '04:24',
      );
      final discover = _mkTrack('wy_3', name: 'Discover', singer: 'Daft Punk', interval: '03:50');
      final discoverMatch = _mkTrack(
        'kw_2',
        name: 'Discover (feat. Guest)',
        singer: 'Daft Punk',
        source: 'kw',
        interval: '03:52',
      );

      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, remastered), isTrue);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, featured), isTrue);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, live), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(live, studio), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(live, liveBracket), isTrue);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, cover), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, coverEn), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, badDuration), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(studio, badArtist), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(alive, aliveMatch), isTrue);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(discover, discoverMatch), isTrue);
    });

    test('findFallbackCandidates filters alt platforms and respects cancelToken; searchFallbackCoverUrl checks offline', () async {
      final orig = _mkTrack('wy_1', name: '晴天 (Remastered)', singer: '周杰伦', interval: '04:29');
      final catalog = _StubCatalogEngine(
        searchResults: {
          'kw': [
            _mkTrack('kw_bad', name: '晴天 (Live)', singer: '周杰伦', source: 'kw', interval: '04:29'),
            _mkTrack('kw_ok', name: '晴天', singer: '周杰伦', source: 'kw', interval: '04:30'),
          ],
          'tx': [
            _mkTrack(
              'tx_ok',
              name: '晴天',
              singer: '周杰伦',
              source: 'tx',
              interval: '04:29',
              picUrl: 'https://img.example/qingtian.jpg',
            ),
          ],
          'kg': [
            _mkTrack('kg_bad', name: '晴天', singer: 'Other', source: 'kg', interval: '04:29'),
          ],
        },
      );
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      probe.applyNativeStatus({'transport': 'wifi', 'isMetered': false, 'hasInternet': true});

      final matcher = CrossPlatformTrackMatcher(catalog: catalog, networkProbe: probe);
      final matches = await matcher.findFallbackCandidates(orig);
      expect(matches.map((m) => m.id).toList(), ['kw:ok', 'tx:ok']);
      expect(catalog.searchedPlatforms, isNot(contains('wy')));

      final cancelled = CancelToken()..cancel('skip');
      expect(await matcher.findFallbackCandidates(orig, cancelToken: cancelled), isEmpty);

      expect(await matcher.searchFallbackCoverUrl(orig), 'https://img.example/qingtian.jpg');

      probe.applyNativeStatus({'transport': 'offline', 'isMetered': false, 'hasInternet': false});
      expect(await matcher.searchFallbackCoverUrl(orig), isNull);
    });
  });

  group('TrackStreamRacer', () {
    test('buildWaveSpecs respects urgent/background limits, 350ms hedge delay, and wave 2 remainder', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('racer_specs_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final sources = List.generate(20, (i) => 'src_$i');
      final streamRacer = TrackStreamRacer(
        sourcePool: _StubSourcePool(sources: sources),
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: proxy,
        urlCache: PlayUrlCache(db: db),
        matcher: CrossPlatformTrackMatcher(catalog: _StubCatalogEngine()),
      );
      final track = _mkTrack('t1');

      final urgentW0 = streamRacer.buildWaveSpecs(
        track: track,
        poolSources: sources,
        requestedQuality: 'flac',
        tiers: TrackStreamRacer.fallbackTiersFor('flac'),
        triedComposite: <String>{},
        wave: 0,
        urgent: true,
      );
      expect(urgentW0.length, TrackStreamRacer.urgentPrimaryLimit + TrackStreamRacer.urgentHedgeLimit);
      expect(urgentW0.take(6).every((s) => s.sourceId.endsWith('@flac') && s.delay == Duration.zero), isTrue);
      expect(
        urgentW0.skip(6).every((s) => s.sourceId.endsWith('@128k') && s.delay == TrackStreamRacer.urgentHedgeDelay),
        isTrue,
      );

      final bgW0 = streamRacer.buildWaveSpecs(
        track: track,
        poolSources: sources,
        requestedQuality: 'flac',
        tiers: TrackStreamRacer.fallbackTiersFor('flac'),
        triedComposite: <String>{},
        wave: 0,
        urgent: false,
      );
      expect(bgW0.length, TrackStreamRacer.backgroundPrimaryLimit + TrackStreamRacer.backgroundHedgeLimit);

      final tried = urgentW0.map((s) => s.sourceId).toSet();
      final w1 = streamRacer.buildWaveSpecs(
        track: track,
        poolSources: sources,
        requestedQuality: 'flac',
        tiers: TrackStreamRacer.fallbackTiersFor('flac'),
        triedComposite: tried,
        wave: 1,
        urgent: true,
      );
      expect(w1.length, 8); // 5 primary + 3 hedge
      tried.addAll(w1.map((s) => s.sourceId));

      final expectedRemaining = sources
          .where(
            (id) =>
                !tried.contains('$id@128k') && !tried.contains('$id@flac'),
          )
          .take(6)
          .toList();
      final w2 = streamRacer.buildWaveSpecs(
        track: track,
        poolSources: sources,
        requestedQuality: 'flac',
        tiers: TrackStreamRacer.fallbackTiersFor('flac'),
        triedComposite: tried,
        wave: 2,
        urgent: true,
      );
      expect(w2.map((s) => s.sourceId).toList(), expectedRemaining.map((id) => '$id@128k').toList());
      expect(w2.every((s) => s.sourceId.endsWith('@128k')), isTrue);
    });

    test('resolveAudioStreamForDownload walks fallback chain, skips AudioCacheProxy, and releases cooldown', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('racer_dl_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);
      final scorer = SourceScorer(db: db);
      final track = _mkTrack('dl_t1');

      for (final tier in const ['flac', '320k', '128k']) {
        for (var i = 0; i < 3; i++) {
          scorer.recordAttempt(
            sourceId: 's1',
            platform: track.source,
            quality: tier,
            outcome: 'success',
            latencyMs: 100,
          );
        }
      }
      scorer.recordAttempt(
        sourceId: 's1',
        platform: track.source,
        quality: '320k',
        outcome: 'failure',
        latencyMs: 100,
      );

      final pool = _StubSourcePool(sources: const ['s1']);
      final streamRacer = TrackStreamRacer(
        sourcePool: pool,
        scorer: scorer,
        racer: SourceRacer(),
        cacheProxy: proxy,
        urlCache: PlayUrlCache(db: db),
        matcher: CrossPlatformTrackMatcher(catalog: _StubCatalogEngine()),
      );

      await expectLater(
        streamRacer.resolveAudioStreamForDownload(track, 'flac'),
        throwsA(isA<Exception>()),
      );
      expect(pool.calls, ['s1:wy:dl_t1:flac', 's1:wy:dl_t1:320k', 's1:wy:dl_t1:128k']);
      for (final tier in const ['flac', '320k', '128k']) {
        expect(proxy.getCompleteFile(AudioCacheProxy.cacheKey(track.id, tier)), isNull);
        expect(scorer.getStats('s1', track.source, tier)!.cooldownUntil, 0);
      }
    });

    test('raceForPlayback wins primary wave, persists PlayUrlCache, and caches via AudioCacheProxy', () async {
      final prevOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      addTearDown(() => HttpOverrides.global = prevOverrides);

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('racer_play_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((req) async {
        final payload = Uint8List(64 * 1024);
        payload[0] = 0x49;
        payload[1] = 0x44;
        payload[2] = 0x33;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.set(HttpHeaders.contentTypeHeader, 'audio/mpeg');
        req.response.contentLength = payload.length;
        req.response.add(payload);
        await req.response.close();
      });

      final urlCache = PlayUrlCache(db: db);
      final streamRacer = TrackStreamRacer(
        sourcePool: _StubSourcePool(
          sources: const ['s1'],
          urlHandler: (_, track, q) async =>
              'http://127.0.0.1:${server.port}/play?id=${track.id}&q=$q',
        ),
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: proxy,
        urlCache: urlCache,
        matcher: CrossPlatformTrackMatcher(catalog: _StubCatalogEngine()),
      );
      final stages = <String>[];
      final track = _mkTrack('play_t1', interval: null);
      final resolved = await streamRacer.raceForPlayback(
        track: track,
        requestedQuality: '320k',
        tiers: TrackStreamRacer.fallbackTiersFor('320k'),
        onStage: stages.add,
      );
      expect(stages, ['resolving_primary']);
      expect(resolved.fromCache, isFalse);
      expect(resolved.sourceName, 's1');
      expect(resolved.quality, '320k');
      expect(urlCache.getCachedUrl(track.id, '320k')?.sourceName, 's1');
      await proxy.waitForDownload(resolved.cacheKey);
      expect(proxy.getCompleteFile(resolved.cacheKey), isNotNull);
    });
  });

  group('TrackWarmupCoordinator', () {
    test('offline->online resets scheduler quality cache without clearing PlayUrlCache; good->excellent expands lookahead', () async {
      final prevOverrides = HttpOverrides.current;
      HttpOverrides.global = null;
      addTearDown(() => HttpOverrides.global = prevOverrides);

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('warmup_net_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      final requestedIds = <String>[];
      server.listen((req) async {
        final id = req.uri.queryParameters['id'] ?? '';
        requestedIds.add(id);
        final payload = Uint8List(64 * 1024);
        payload[0] = 0x49;
        payload[1] = 0x44;
        payload[2] = 0x33;
        req.response.statusCode = HttpStatus.ok;
        req.response.headers.set(HttpHeaders.contentTypeHeader, 'audio/mpeg');
        req.response.contentLength = payload.length;
        req.response.add(payload);
        await req.response.close();
      });

      final probe = NetworkProbeService(
        useNativeChannel: false,
        activeProbeRunner: () async => 90,
      );
      addTearDown(probe.dispose);
      probe.applyNativeStatus({'transport': 'wifi', 'isMetered': false, 'hasInternet': true});
      await Future<void>.delayed(Duration.zero);
      expect(probe.snapshot.tier, NetworkQualityTier.good);
      expect(probe.currentPolicy.queuePrefetchLookahead, 12);

      final urlCache = PlayUrlCache(db: db);
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final sourcePool = _StubSourcePool(
        sources: const ['s1'],
        urlHandler: (_, track, q) async =>
            'http://127.0.0.1:${server.port}/a?id=${track.id}&q=$q',
      );
      final matcher = CrossPlatformTrackMatcher(catalog: _StubCatalogEngine(), networkProbe: probe);
      final streamRacer = TrackStreamRacer(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        matcher: matcher,
        networkProbe: probe,
      );
      final coordinator = TrackWarmupCoordinator(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        streamRacer: streamRacer,
        resolveEffectiveQuality: () => '320k',
        hasInstantCache: (track, {desiredQuality}) =>
            proxy.getCompleteFile(AudioCacheProxy.cacheKey(track.id, desiredQuality ?? '320k')) !=
            null,
        hasValidDownloadedAudio: (_) => false,
        resolveLyric: (_) async => null,
        resolveCoverUrl: (_) async => null,
        networkProbe: probe,
      );
      addTearDown(coordinator.dispose);

      // 1. Seed PlayUrlCache entry that must survive offline -> online transition
      urlCache.saveCachedUrl('keep_me', '320k', 'https://cdn.example/keep.mp3', 's1');

      // 2. Build a 17-track queue on good (lookahead = 12 -> warms q1..q12, NOT q13..q15)
      final queue = List.generate(17, (i) => _mkTrack('q$i'));
      coordinator.prefetchUpcoming(queue, 0);
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(requestedIds, contains('wy:q12'));
      expect(requestedIds, isNot(contains('wy:q13')));

      // 3. Upgrade good -> excellent (lookahead 12 -> 15) must re-trigger prefetchUpcoming for q13..q15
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
      await Future<void>.delayed(const Duration(milliseconds: 300));
      expect(probe.snapshot.tier, NetworkQualityTier.excellent);
      expect(requestedIds, contains('wy:q13'));
      expect(requestedIds, contains('wy:q15'));
      expect(requestedIds, isNot(contains('wy:q16')));

      // 4. Transition online -> offline -> online must reset scheduler._audioDone without clearing PlayUrlCache
      final prefetchedCallsBefore = sourcePool.calls.where((c) => c.contains(':wy:q1:')).length;
      probe.applyNativeStatus({'transport': 'offline', 'isMetered': false, 'hasInternet': false});
      await Future<void>.delayed(Duration.zero);
      // Clear cached file for q1 so a re-run after resetQualityCache() triggers a fresh fetch
      // (whereas if resetQualityCache() were NOT called, PrefetchScheduler._audioDone would skip q1).
      final q1File = proxy.getCompleteFile(AudioCacheProxy.cacheKey('wy:q1', '320k'));
      q1File?.deleteSync();
      // Keep PlayUrlCache untouched across offline -> online
      probe.applyNativeStatus({'transport': 'wifi', 'isMetered': false, 'hasInternet': true});
      await Future<void>.delayed(const Duration(milliseconds: 300));

      expect(urlCache.getCachedUrl('keep_me', '320k')?.url, 'https://cdn.example/keep.mp3');
      final prefetchedCallsAfter = sourcePool.calls.where((c) => c.contains(':wy:q1:')).length;
      expect(prefetchedCallsAfter, greaterThan(prefetchedCallsBefore));
    });

    test('urlPreResolveQueue caps at 40, speculativeTouchWarm warms URL only, and joinInFlightAudio joins within 700ms', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('warmup_queue_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final urlCache = PlayUrlCache(db: db);
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final warmGate = Completer<void>();
      final sourcePool = _StubSourcePool(
        sources: const ['s1'],
        urlHandler: (_, track, q) async {
          if (track.id == 'wy:touch_me') {
            return 'https://cdn.example/touch.mp3';
          }
          await warmGate.future;
          return 'https://cdn.example/${track.id}.mp3';
        },
      );
      final matcher = CrossPlatformTrackMatcher(catalog: _StubCatalogEngine());
      final streamRacer = TrackStreamRacer(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        matcher: matcher,
      );
      final coordinator = TrackWarmupCoordinator(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        streamRacer: streamRacer,
        resolveEffectiveQuality: () => '320k',
        hasInstantCache: (_, {desiredQuality}) => false,
        hasValidDownloadedAudio: (_) => false,
        resolveLyric: (_) async => null,
        resolveCoverUrl: (_) async => null,
      );
      addTearDown(() {
        if (!warmGate.isCompleted) warmGate.complete();
        coordinator.dispose();
      });

      // Hold urgent playback so queued URL pre-resolves stay queued for cap verification
      coordinator.scheduler.beginUrgentPlayback();
      coordinator.scheduleLightUrlPreResolve(List.generate(55, (i) => _mkTrack('p$i')));
      expect(coordinator.urlPreResolveQueueLength, 40);
      coordinator.scheduler.endUrgentPlayback();

      // Speculative touch warm saves URL into PlayUrlCache without touching AudioCacheProxy
      final touchTrack = _mkTrack('touch_me');
      coordinator.speculativeTouchWarm(touchTrack);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(urlCache.getCachedUrl(touchTrack.id, '320k')?.url, 'https://cdn.example/touch.mp3');
      expect(proxy.getCompleteFile(AudioCacheProxy.cacheKey(touchTrack.id, '320k')), isNull);

      // joinInFlightAudio returns null when nothing in flight
      expect(await coordinator.joinInFlightAudio(AudioCacheProxy.cacheKey('none', '320k')), isNull);

      // joinInFlightAudio times out cleanly when prefetch exceeds timeout
      final pendingTrack = _mkTrack('slow_prefetch');
      final prefetchFuture = coordinator.prefetchTrack(pendingTrack);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      final joined = await coordinator.joinInFlightAudio(
        AudioCacheProxy.cacheKey('slow_prefetch', '320k'),
        timeout: const Duration(milliseconds: 40),
      );
      expect(joined, isNull);
      warmGate.complete();
      await prefetchFuture;
    });

    test('failed background prefetchTrack does not poison PlayUrlCache unplayable negative cache',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('warmup_fail_unplayable_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      addTearDown(proxy.dispose);

      final urlCache = PlayUrlCache(db: db);
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final sourcePool = _StubSourcePool(
        sources: const ['s1', 's2'],
        urlHandler: (_, _, _) async => throw Exception('primary VIP restricted'),
      );
      final matcher = CrossPlatformTrackMatcher(catalog: _StubCatalogEngine());
      final streamRacer = TrackStreamRacer(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        matcher: matcher,
      );
      final coordinator = TrackWarmupCoordinator(
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: proxy,
        urlCache: urlCache,
        streamRacer: streamRacer,
        resolveEffectiveQuality: () => '320k',
        hasInstantCache: (_, {desiredQuality}) => false,
        hasValidDownloadedAudio: (_) => false,
        resolveLyric: (_) async => null,
        resolveCoverUrl: (_) async => null,
      );
      addTearDown(coordinator.dispose);

      final track0 = _mkTrack('vip_track_0');
      final track1 = _mkTrack('vip_track_1');
      await coordinator.prefetchTrack(track0);
      await coordinator.prefetchTrack(track1);

      expect(sourcePool.calls, isNotEmpty);
      expect(urlCache.isRecentlyUnplayable(track0.id), isFalse);
      expect(urlCache.isRecentlyUnplayable(track1.id), isFalse);
    });
  });
}
