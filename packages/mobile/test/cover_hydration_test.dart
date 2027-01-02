import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/download/download_service.dart';
import 'package:koda_mobile/core/download/download_store.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/net/network_probe.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/cover_hydration_scheduler.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/widgets/cover_art_image.dart';
import 'package:koda_mobile/features/widgets/track_tile.dart';
import 'package:koda_mobile/theme/journal_theme.dart';
import 'package:path/path.dart' as p;

MusicTrack _mkTrack(
  String id, {
  String source = 'kg',
  String? picUrl,
}) {
  return MusicTrack(
    id: '${source}_$id',
    name: 'Track $id',
    singer: 'Artist $id',
    source: source,
    musicId: id,
    albumName: 'Album $id',
    picUrl: picUrl,
  );
}

class _StubCoverResolver extends TrackResolver {
  _StubCoverResolver({
    required super.db,
    required super.catalog,
    required super.sourcePool,
    required super.scorer,
    required super.racer,
    required super.cacheProxy,
    required super.downloadStore,
    required super.networkProbe,
    required this.onResolveCover,
  });

  final Future<String?> Function(MusicTrack track) onResolveCover;

  @override
  Future<String?> resolveCoverUrl(
    MusicTrack track, {
    bool ignoreExistingPicUrl = false,
  }) {
    return onResolveCover(track);
  }
}

void main() {
  group('CatalogEngine stale cover-less snapshot invalidation', () {
    test('peekSonglistDetail and peekTopSongsDetail return null for disk snapshots where all tracks lack valid covers', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final catalog = CatalogEngine(bundleCode: '', db: db);
      addTearDown(catalog.dispose);

      final staleTracks = <MusicTrack>[
        _mkTrack('101', source: 'kg', picUrl: null),
        _mkTrack('102', source: 'kg', picUrl: ''),
        _mkTrack('103', source: 'tx', picUrl: 'https://y.gtimg.cn/music/photo_new/T002R500x500M0000.jpg'),
      ];
      db.saveCatalogSnapshot(
        'songlistDetail::kg::id_3382855::1',
        jsonEncode(staleTracks.map((t) => t.toJson()).toList()),
      );
      db.saveCatalogSnapshot(
        'topSongsDetail::kw::board_1::1',
        jsonEncode(staleTracks.map((t) => t.toJson()).toList()),
      );

      expect(catalog.peekSonglistDetail('kg', 'id_3382855'), isNull);
      expect(catalog.peekTopSongsDetail('kw', 'board_1'), isNull);

      final freshTracks = <MusicTrack>[
        _mkTrack('101', source: 'kg', picUrl: 'https://imge.kugou.com/stdmusic/400/20250228/cover1.jpg'),
        _mkTrack('102', source: 'kg', picUrl: null),
      ];
      db.saveCatalogSnapshot(
        'songlistDetail::kg::id_3382855::1',
        jsonEncode(freshTracks.map((t) => t.toJson()).toList()),
      );
      db.saveCatalogSnapshot(
        'topSongsDetail::kw::board_1::1',
        jsonEncode(freshTracks.map((t) => t.toJson()).toList()),
      );

      final hydratedSonglist = catalog.peekSonglistDetail('kg', 'id_3382855');
      expect(hydratedSonglist, isNotNull);
      expect(hydratedSonglist!.length, 2);
      expect(hydratedSonglist.first.picUrl, contains('cover1.jpg'));

      final hydratedChart = catalog.peekTopSongsDetail('kw', 'board_1');
      expect(hydratedChart, isNotNull);
      expect(hydratedChart!.length, 2);
    });
  });

  group('CoverHydrationScheduler', () {
    test('deduplicates concurrent lookups, caps concurrency, caches results, and backfills callback', () async {
      var active = 0;
      var maxActive = 0;
      var fetchCalls = 0;
      final resolvedCallbacks = <String, String>{};
      final gates = <String, Completer<String?>>{};

      final scheduler = CoverHydrationScheduler(
        maxConcurrency: 2,
        fetcher: (track) async {
          fetchCalls += 1;
          active += 1;
          if (active > maxActive) maxActive = active;
          final gate = gates.putIfAbsent(track.trackKey, () => Completer<String?>());
          try {
            return await gate.future;
          } finally {
            active -= 1;
          }
        },
        onResolved: (trackKey, url) {
          resolvedCallbacks[trackKey] = url;
        },
      );
      addTearDown(scheduler.dispose);

      final t1 = _mkTrack('1', source: 'kg', picUrl: null);
      final t2 = _mkTrack('2', source: 'kw', picUrl: null);
      final t3 = _mkTrack('3', source: 'tx', picUrl: null);

      // Concurrent duplicate requests for t1 should coalesce into ONE fetch
      final f1a = scheduler.resolve(t1);
      final f1b = scheduler.resolve(t1);
      final f2 = scheduler.resolve(t2);
      final f3 = scheduler.resolve(t3);

      await Future<void>.delayed(Duration.zero);
      expect(maxActive, 2);
      expect(fetchCalls, 2); // t3 is queued waiting for a slot

      gates[t1.trackKey]!.complete('http://imge.kugou.com/stdmusic/{size}/a.jpg');
      gates[t2.trackKey]!.complete('https://img3.kuwo.cn/star/albumcover/300/b.jpg');
      await Future<void>.delayed(Duration.zero);

      expect(fetchCalls, 3); // t3 now started
      gates[t3.trackKey]!.complete(null);

      final results = await Future.wait([f1a, f1b, f2, f3]);
      expect(results[0], 'https://imge.kugou.com/stdmusic/400/a.jpg');
      expect(results[1], 'https://imge.kugou.com/stdmusic/400/a.jpg');
      expect(results[2], 'https://img3.kuwo.cn/star/albumcover/300/b.jpg');
      expect(results[3], isNull);

      expect(resolvedCallbacks[t1.trackKey], 'https://imge.kugou.com/stdmusic/400/a.jpg');
      expect(resolvedCallbacks[t2.trackKey], 'https://img3.kuwo.cn/star/albumcover/300/b.jpg');
      expect(resolvedCallbacks.containsKey(t3.trackKey), isFalse);

      // Subsequent calls hit memory cache with zero additional fetches
      expect(scheduler.peek(t1.trackKey), 'https://imge.kugou.com/stdmusic/400/a.jpg');
      expect(await scheduler.resolve(t1), 'https://imge.kugou.com/stdmusic/400/a.jpg');
      expect(await scheduler.resolve(t3), isNull);
      expect(fetchCalls, 3);
    });

    test('does not poison cache when offline', () async {
      var offline = true;
      var fetchCalls = 0;
      final scheduler = CoverHydrationScheduler(
        isOffline: () => offline,
        fetcher: (track) async {
          fetchCalls += 1;
          return 'https://p1.music.126.net/ok/cover.jpg';
        },
      );
      addTearDown(scheduler.dispose);

      final t = _mkTrack('9', source: 'wy', picUrl: null);
      expect(await scheduler.resolve(t), isNull);
      expect(fetchCalls, 0);

      offline = false;
      expect(await scheduler.resolve(t), 'https://p1.music.126.net/ok/cover.jpg?param=400y400');
      expect(fetchCalls, 1);
    });
  });

  group('TrackTile lazy cover hydration', () {
    testWidgets('hydrates missing track cover via TrackResolver and updates CoverArtImage', (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('al_cover_hydrate_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory(p.join(tmpDir.path, 'downloads')),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: p.join(tmpDir.path, 'cache'),
        db: db,
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      final dlService = DownloadService(
        store: store,
        db: db,
        cacheProxy: cacheProxy,
        networkProbe: probe,
        resolveAudioStream: (_, _, _) async => null,
      );
      await dlService.init();
      addTearDown(dlService.dispose);

      final catalog = CatalogEngine(bundleCode: '', db: db);
      addTearDown(catalog.dispose);
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final completer = Completer<String?>();
      var resolveCalls = 0;

      final resolver = _StubCoverResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        downloadStore: store,
        networkProbe: probe,
        onResolveCover: (track) {
          resolveCalls += 1;
          return completer.future;
        },
      );
      addTearDown(resolver.dispose);

      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
        roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
        downloadStore: store,
        downloadService: dlService,
        networkProbe: probe,
      );

      final track = _mkTrack('555', source: 'kg', picUrl: null);
      db.upsertTrack(track);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: Scaffold(
              body: TrackTile(track: track, onTap: () {}),
            ),
          ),
        ),
      );

      expect(resolveCalls, 1);
      final before = tester.widget<CoverArtImage>(find.byType(CoverArtImage));
      expect(before.url, isNull);

      completer.complete('https://imge.kugou.com/stdmusic/400/20250228/hydrated.jpg');
      await tester.pump();
      await tester.pump();

      final after = tester.widget<CoverArtImage>(find.byType(CoverArtImage));
      expect(after.url, 'https://imge.kugou.com/stdmusic/400/20250228/hydrated.jpg');
      expect(db.getTrack(track.trackKey)?.picUrl, 'https://imge.kugou.com/stdmusic/400/20250228/hydrated.jpg');
    });
  });
}
