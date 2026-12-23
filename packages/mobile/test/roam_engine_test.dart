import 'dart:io';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/roam_models.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/discover/roam_radio_card.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeWyGraphClient extends WyGraphClient {
  _FakeWyGraphClient({required super.catalog});

  @override
  Future<({String wySongId, String? wyArtistId})?> resolveWySong(MusicTrack track) async {
    return (wySongId: track.musicId, wyArtistId: 'artist_1');
  }

  @override
  Future<List<({String id, String name, int trackCount})>> getSimiPlaylists(
    String wySongId,
  ) async {
    return const [
      (id: 'pl_1', name: '华语精选', trackCount: 50),
      (id: 'pl_2', name: '深夜民谣', trackCount: 40),
    ];
  }

  @override
  Future<({String id, String name, List<String> trackIds, List<String> tags})?>
      getPlaylistTrackIds(String playlistId) async {
    if (playlistId == 'pl_1') {
      return (
        id: 'pl_1',
        name: '华语精选',
        trackIds: const ['101', '102', '103', '104'],
        tags: const ['华语', '民谣'],
      );
    }
    return (
      id: 'pl_2',
      name: '深夜民谣',
      trackIds: const ['101', '102', '105', '106'],
      tags: const ['民谣', '夜晚'],
    );
  }

  @override
  Future<List<MusicTrack>> getSongsDetailBatch(List<String> wySongIds) async {
    return wySongIds
        .map(
          (id) => MusicTrack(
            id: 'wy_$id',
            name: '共现歌曲 $id',
            singer: '歌手 $id',
            source: 'wy',
            musicId: id,
          ),
        )
        .toList();
  }

  @override
  Future<List<MusicTrack>> getSimiSongs(String wySongId) async {
    return const [
      MusicTrack(
        id: 'wy_201',
        name: '相似歌曲 A',
        singer: '歌手 A',
        source: 'wy',
        musicId: '201',
      ),
      MusicTrack(
        id: 'wy_202',
        name: '某首歌 (伴奏)',
        singer: '歌手 B',
        source: 'wy',
        musicId: '202',
      ),
    ];
  }

  @override
  Future<List<MusicTrack>> getArtistTopSongs(String wyArtistId) async {
    return const [
      MusicTrack(
        id: 'wy_301',
        name: '歌手延伸曲',
        singer: '常听歌手',
        source: 'wy',
        musicId: '301',
      ),
    ];
  }

  @override
  Future<({List<MusicTrack> tracks, String? playlistId})> getTagDiscoveryTracks(String tag) async {
    return (
      tracks: [
        MusicTrack(
          id: 'wy_tag_${tag}_1',
          name: '$tag 探索曲 1',
          singer: '$tag 歌手 1',
          source: 'wy',
          musicId: '401',
        ),
        MusicTrack(
          id: 'wy_tag_${tag}_2',
          name: '$tag 探索曲 2',
          singer: '$tag 歌手 2',
          source: 'wy',
          musicId: '402',
        ),
      ],
      playlistId: 'wy:tag_$tag',
    );
  }
}

void main() {
  test('RoamNormalize normalizes titles, fingerprints, noise tracks, and decay weights', () {
    expect(RoamNormalize.normalizeTitle('晴天 (Live)'), '晴天');
    expect(
      RoamNormalize.trackFingerprint('七里香 (正式版)', '周杰伦 / 方文山'),
      '七里香|周杰伦',
    );
    expect(RoamNormalize.isNoiseTrack('晴天 (伴奏)'), isTrue);
    expect(RoamNormalize.isNoiseTrack('晴天 (0.8x变速)'), isTrue);
    expect(RoamNormalize.isNoiseTrack('晴天'), isFalse);
    expect(RoamNormalize.isNoiseTrack('晴天 (伴奏)', ['晴天 (伴奏)']), isFalse);

    final now = DateTime.now().millisecondsSinceEpoch;
    expect(RoamNormalize.decayWeight(now, now, halfLifeDays: 30), closeTo(1.0, 0.01));
    expect(
      RoamNormalize.decayWeight(now - 30 * 24 * 60 * 60 * 1000, now, halfLifeDays: 30),
      closeTo(0.5, 0.01),
    );
  });

  test('WyGraphClient.encryptWeapiPayload produces valid params & 256-char hex encSecKey', () {
    final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
    final client = WyGraphClient(catalog: catalog);
    final body = client.encryptWeapiPayload({'songid': 12345, 'limit': 5, 'offset': 0});
    final parsed = Uri.splitQueryString(body);
    expect(parsed['params'], isNotNull);
    expect(parsed['params']!.isNotEmpty, isTrue);
    expect(parsed['encSecKey'], isNotNull);
    expect(parsed['encSecKey']!.length, 256);
  });

  test('RoamEngine.rankCooccurringTrackIds prioritizes tracks appearing in multiple playlists', () {
    final ranked = RoamEngine.rankCooccurringTrackIds(
      const [
        (id: 'pl_1', trackIds: ['10', '20', '30'], tags: ['华语'], weight: 1.0),
        (id: 'pl_2', trackIds: ['20', '40'], tags: ['民谣'], weight: 1.0),
      ],
      {'10'},
    );
    expect(ranked.first.wySongId, '20');
    expect(ranked.first.cooccurCount, 2);
    expect(ranked.any((e) => e.wySongId == '10'), isFalse);
  });

  test('RoamEngine generates co-occurrence batch, filters noise/dislikes, and pivots on 2 early skips',
      () async {
    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    // Seed 3 loved tracks so profile.hasTasteHistory == true
    for (var i = 1; i <= 3; i++) {
      db.addTrackToPlaylist(
        'love',
        MusicTrack(
          id: 'wy_$i',
          name: '喜欢歌曲 $i',
          singer: '喜欢歌手 $i',
          source: 'wy',
          musicId: '$i',
        ),
      );
    }

    final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
    final engine = RoamEngine(db: db, graphClient: _FakeWyGraphClient(catalog: catalog));

    final summary = engine.getProfileSummary();
    expect(summary.hasTasteHistory, isTrue);
    expect(summary.libraryCount, 3);

    final batch = await engine.start(mode: RoamMode.defaultMode);
    expect(batch.sessionId, isNotEmpty);
    expect(batch.tracks, isNotEmpty);
    // Noise track "(伴奏)" must be filtered out
    expect(batch.tracks.any((t) => t.track.name.contains('伴奏')), isFalse);
    // Multi-playlist co-occurring track '101' or '102' should have cooccurCount == 2
    final cooccurItem = batch.tracks.where((t) => t.reason.route == RoamRouteKind.cooccur).first;
    expect(cooccurItem.reason.cooccurCount, 2);
    expect(cooccurItem.reason.label, contains('多歌单共现'));

    // First early skip -> no pivot yet
    final fb1 = engine.feedback(
      sessionId: batch.sessionId,
      track: batch.tracks[0].track,
      event: RoamFeedbackType.skipEarly,
    );
    expect(fb1.shouldRefreshUpcoming, isFalse);
    expect(fb1.consecutiveEarlySkips, 1);

    // Second consecutive early skip -> triggers pivot!
    final fb2 = engine.feedback(
      sessionId: batch.sessionId,
      track: batch.tracks[1].track,
      event: RoamFeedbackType.skipEarly,
    );
    expect(fb2.shouldRefreshUpcoming, isTrue);

    // Dislike persists into dislike_list
    engine.feedback(
      sessionId: batch.sessionId,
      track: batch.tracks[2].track,
      event: RoamFeedbackType.dislike,
    );
    expect(db.getDislikeList(), isNotEmpty);
  });

  testWidgets('RoamRadioCard renders idle state, cold-start tags, and mode switcher', (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_roam_widget_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
    final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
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
    );
    final handler = AnyListenAudioHandler(db: db, resolver: resolver);
    final roamEngine = RoamEngine(db: db, graphClient: _FakeWyGraphClient(catalog: catalog));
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
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const Scaffold(
            body: SingleChildScrollView(
              padding: EdgeInsets.all(16),
              child: RoamRadioCard(),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('私人漫游'), findsOneWidget);
    expect(find.text('开启私人漫游'), findsOneWidget);
    expect(find.text('开始漫游'), findsOneWidget);
    expect(find.text('默认'), findsOneWidget);
    expect(find.text('熟悉'), findsOneWidget);
    expect(find.text('探索'), findsOneWidget);
    // Cold-start tags shown because user library is empty
    expect(find.text('选 1~4 个偏好风格（可选）'), findsOneWidget);
    expect(find.text('民谣'), findsOneWidget);

    // Tapping a cold-start tag selects it cleanly without errors
    await tester.tap(find.text('民谣'));
    await tester.pump();
    expect(find.text('民谣'), findsOneWidget);

    // Unmount cleanly so background prewarm timer is cancelled on dispose
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
