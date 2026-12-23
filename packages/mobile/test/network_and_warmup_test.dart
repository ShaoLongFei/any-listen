import 'dart:io';
import 'dart:math';

import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/fast_http_client.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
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
      const orig = MusicTrack(
        id: 'kg_1',
        name: "We Can't Stop (Radio Edit)",
        singer: 'Miley Cyrus',
        source: 'kg',
        musicId: '1',
        interval: '03:51',
      );
      const goodMatch = MusicTrack(
        id: 'wy_99',
        name: "We Can't Stop",
        singer: 'Miley Cyrus',
        source: 'wy',
        musicId: '99',
        interval: '03:52',
      );
      const wrongSinger = MusicTrack(
        id: 'wy_100',
        name: "We Can't Stop",
        singer: 'Random Cover Band',
        source: 'wy',
        musicId: '100',
        interval: '03:51',
      );
      const wrongDuration = MusicTrack(
        id: 'wy_101',
        name: "We Can't Stop",
        singer: 'Miley Cyrus',
        source: 'wy',
        musicId: '101',
        interval: '01:30',
      );

      expect(TrackResolver.isSameSongCandidate(orig, goodMatch), isTrue);
      expect(TrackResolver.isSameSongCandidate(orig, wrongSinger), isFalse);
      expect(TrackResolver.isSameSongCandidate(orig, wrongDuration), isFalse);
    });
  });
}
