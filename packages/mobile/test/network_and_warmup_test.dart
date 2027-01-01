import 'dart:io';
import 'dart:math';

import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/net/fast_http_client.dart';
import 'package:koda_mobile/core/player/cross_platform_track_matcher.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('FastDnsCache & FastHttpPool', () {
    test('caches DNS lookups, deduplicates concurrent lookups, and orders IPv4 before IPv6',
        () async {
      var lookupCalls = 0;
      final cache = FastDnsCache(
        ttl: const Duration(minutes: 5),
        lookupFn: (host) async {
          lookupCalls++;
          await Future<void>.delayed(const Duration(milliseconds: 20));
          return [
            InternetAddress('240e::1'),
            InternetAddress('1.2.3.4'),
            InternetAddress('240e::2'),
            InternetAddress('5.6.7.8'),
          ];
        },
      );

      // Concurrent lookups to same host should single-flight into 1 upstream call
      final results = await Future.wait([
        cache.lookup('music.example.com'),
        cache.lookup('MUSIC.EXAMPLE.COM'),
        cache.lookup('music.example.com'),
      ]);
      expect(lookupCalls, 1);
      expect(results.first.map((a) => a.address).toList(), [
        '1.2.3.4',
        '5.6.7.8',
        '240e::1',
        '240e::2',
      ]);

      // Subsequent lookup hits cache
      final cached = await cache.lookup('music.example.com');
      expect(lookupCalls, 1);
      expect(cached.first.address, '1.2.3.4');

      // IP literal bypasses DNS completely
      final ipRes = await cache.lookup('103.79.184.97');
      expect(lookupCalls, 1);
      expect(ipRes.single.address, '103.79.184.97');

      // Invalidation forces fresh lookup
      cache.invalidate('music.example.com');
      await cache.lookup('music.example.com');
      expect(lookupCalls, 2);
    });

    test('FastHttpPool routes Dio requests through DNS cache connectionFactory', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((req) async {
        req.response.write('ok-fast-pool');
        await req.response.close();
      });

      var resolvedHosts = <String>[];
      final dns = FastDnsCache(
        lookupFn: (host) async {
          resolvedHosts.add(host);
          return [InternetAddress.loopbackIPv4];
        },
      );
      final pool = FastHttpPool(dnsCache: dns);
      addTearDown(pool.close);

      final dio = pool.createDio(BaseOptions(responseType: ResponseType.plain));
      final resp = await dio.get<String>('http://fake-music-api.test:${server.port}/ping');
      expect(resp.statusCode, 200);
      expect(resp.data, 'ok-fast-pool');
      expect(resolvedHosts, ['fake-music-api.test']);
    });
  });

  group('Cold-Start SourceScorer Priors', () {
    test('brand-new install leads with top cold-start prior sources and yields to live telemetry',
        () {
      final scorer = SourceScorer(random: Random(42));
      final now = 1_700_000_000_000;
      final picked = scorer.selectCandidates(
        candidateSourceIds: ['juhe', 'feichangdao', 'changqing', 'helloworld', 'fish', 'qingliang'],
        platform: 'kg',
        quality: '128k',
        limit: 3,
        urgent: true,
        nowMs: now,
      );
      expect(picked.take(2).map((c) => c.sourceId).toList(), ['fish', 'helloworld']);

      // Once live telemetry proves another source is fast & reliable, live stats override priors
      for (var i = 0; i < 5; i++) {
        scorer.recordAttempt(
          sourceId: 'qingliang',
          platform: 'kg',
          quality: '128k',
          outcome: 'success',
          latencyMs: 180,
          nowMs: now - 1000,
        );
      }
      final afterLive = scorer.selectCandidates(
        candidateSourceIds: ['juhe', 'helloworld', 'fish', 'qingliang'],
        platform: 'kg',
        quality: '128k',
        limit: 3,
        urgent: true,
        nowMs: now,
      );
      expect(afterLive.first.sourceId, 'qingliang');
    });
  });

  group('MobileDatabase Tier-2 URL cache & SWR Catalog Snapshots', () {
    test('persists music_url with TTL and catalog_snapshot across DB reopen', () {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_swr_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final dbPath = '${tmpDir.path}/swr.sqlite';

      final db1 = MobileDatabase.open(dbPath);
      db1.saveCachedMusicUrl('kg_123::128k', 'https://cdn.example.com/a.mp3', 'fish');
      db1.saveCatalogSnapshot('topSongs::kg', '[{"id":"8888","name":"TOP500","source":"kg"}]');
      db1.close();

      final db2 = MobileDatabase.open(dbPath);
      addTearDown(db2.close);
      final urlHit = db2.getCachedMusicUrl('kg_123::128k');
      expect(urlHit, isNotNull);
      expect(urlHit!.url, 'https://cdn.example.com/a.mp3');
      expect(urlHit.sourceId, 'fish');

      // Expired TTL check
      expect(db2.getCachedMusicUrl('kg_123::128k', maxAgeMs: -1), isNull);

      final snap = db2.getCatalogSnapshot('topSongs::kg');
      expect(snap, contains('TOP500'));
    });
  });

  group('Cross-platform same-song matcher', () {
    test('matches identical song across platforms and rejects covers/wrong duration', () {
      final orig = MusicTrack(
        id: 'kg_1',
        name: "We Can't Stop (Radio Edit)",
        singer: 'Miley Cyrus',
        source: 'kg',
        musicId: '1',
        interval: '03:51',
      );
      final goodMatch = MusicTrack(
        id: 'wy_99',
        name: "We Can't Stop",
        singer: 'Miley Cyrus',
        source: 'wy',
        musicId: '99',
        interval: '03:52',
      );
      final wrongSinger = MusicTrack(
        id: 'wy_100',
        name: "We Can't Stop",
        singer: 'Random Cover Band',
        source: 'wy',
        musicId: '100',
        interval: '03:51',
      );
      final wrongDuration = MusicTrack(
        id: 'wy_101',
        name: "We Can't Stop",
        singer: 'Miley Cyrus',
        source: 'wy',
        musicId: '101',
        interval: '01:30',
      );

      expect(CrossPlatformTrackMatcher.isSameSongCandidate(orig, goodMatch), isTrue);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(orig, wrongSinger), isFalse);
      expect(CrossPlatformTrackMatcher.isSameSongCandidate(orig, wrongDuration), isFalse);
    });
  });

  group('CatalogEngine background prewarm & deduplication', () {
    test('prewarmPlatform caches charts, previews, songlists, sorts, tags and deduplicates concurrent callers',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final engine = _FakeCatalogEngine(db: db);
      // Fire prewarm and concurrent UI requests at the exact same time
      await Future.wait<dynamic>([
        engine.prewarmPlatform('kg'),
        engine.getTopSongs('kg'),
        engine.getSonglists(source: 'kg', sortId: '5', limit: 24),
        engine.getSonglistSorts('kg'),
        engine.getSonglistTagCatalog('kg'),
      ]);

      // Each upstream action must have executed exactly once thanks to in-flight deduplication
      expect(engine.callCounts['topSongs'], 1);
      expect(engine.callCounts['songlist'], 1);
      expect(engine.callCounts['songlistSorts'], 1);
      expect(engine.callCounts['songlistTags'], 1);
      expect(engine.callCounts['topSongsDetail'], 2);

      // Synchronous peek helpers immediately hydrate Charts & Songlists tabs with 0ms delay
      expect(engine.peekTopSongs('kg')?.length, 2);
      expect(engine.peekTopSongsDetail('kg', 'b1')?.first.name, '晴天');
      expect(engine.peekSonglists('kg', sortId: '5')?.length, 2);
      expect(engine.peekSonglistSorts('kg')?.first.name, '推荐');
      expect(engine.peekSonglistTagCatalog('kg')?.hotTags.first.name, '流行');

      // SQLite snapshots also persisted for next cold start
      expect(db.getCatalogSnapshot('topSongs::kg'), isNotNull);
      expect(db.getCatalogSnapshot('songlist::kg::5::::1'), isNotNull);
    });
  });
}

class _FakeCatalogEngine extends CatalogEngine {
  _FakeCatalogEngine({super.db}) : super(bundleCode: '');

  final Map<String, int> callCounts = {};

  @override
  Future<dynamic> invokeRaw(String action, Map<String, dynamic> params) async {
    callCounts[action] = (callCounts[action] ?? 0) + 1;
    await Future<void>.delayed(const Duration(milliseconds: 15));
    switch (action) {
      case 'topSongs':
        return [
          {'id': 'b1', 'name': '飙升榜', 'pic': 'https://img/1.jpg'},
          {'id': 'b2', 'name': '热歌榜', 'pic': 'https://img/2.jpg'},
        ];
      case 'topSongsDetail':
        return {
          'list': [
            {
              'songmid': 'm1',
              'name': '晴天',
              'singer': '周杰伦',
              'interval': '04:29',
            },
          ],
        };
      case 'songlist':
        return {
          'list': [
            {'id': 's1', 'name': '深夜循环', 'author': 'A'},
            {'id': 's2', 'name': '通勤精选', 'author': 'B'},
          ],
        };
      case 'songlistSorts':
        return [
          {'id': '5', 'name': '{songlist.sort.recommend}'},
          {'id': '6', 'name': '{songlist.sort.hot}'},
        ];
      case 'songlistTags':
        return {
          'hotTags': [
            {'id': 't1', 'name': '流行'},
          ],
          'tags': [
            {
              'name': '语种',
              'list': [
                {'id': 't2', 'name': '华语'},
              ],
            },
          ],
        };
      default:
        return null;
    }
  }
}
