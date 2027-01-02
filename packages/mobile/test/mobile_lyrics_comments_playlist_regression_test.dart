import 'dart:async';
import 'dart:io';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/comments/comment_aggregator.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/pause_keep_alive_controller.dart';
import 'package:koda_mobile/core/player/playback_fsm.dart';
import 'package:koda_mobile/core/player/playback_queue_controller.dart';
import 'package:koda_mobile/core/player/playback_state_projector.dart';
import 'package:koda_mobile/core/player/sound_effect_controller.dart';
import 'package:koda_mobile/core/player/track_load_coordinator.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/player_sheet/hot_comments_view.dart';
import 'package:koda_mobile/features/player_sheet/netease_lyrics_view.dart';
import 'package:koda_mobile/features/songlists/songlists_screen.dart';
import 'package:koda_mobile/features/widgets/collection_detail_page.dart';
import 'package:koda_mobile/theme/journal_theme.dart';

MusicTrack _track(int id, {String source = 'wy', String? picUrl}) => MusicTrack(
      id: '${source}_$id',
      name: 'Song $id',
      singer: 'Singer $id',
      source: source,
      musicId: '$id',
      picUrl: picUrl,
    );

class _FakeLyricResolver extends TrackResolver {
  _FakeLyricResolver({
    required super.db,
    required super.catalog,
    required super.sourcePool,
    required super.scorer,
    required super.racer,
    required super.cacheProxy,
    required this.onResolveLyric,
  });

  final Future<LyricData?> Function(MusicTrack track) onResolveLyric;

  @override
  Future<LyricData?> resolveLyric(MusicTrack track) => onResolveLyric(track);
}

class _CachedCommentAggregator extends CommentAggregator {
  _CachedCommentAggregator(this._byId)
      : super(catalog: CatalogEngine(bundleCode: ''));

  final Map<String, AggregatedCommentsResult> _byId;

  @override
  AggregatedCommentsResult? peekCached(MusicTrack track) => _byId[track.id];

  @override
  Future<AggregatedCommentsResult> fetchAggregatedHotComments(
    MusicTrack track, {
    bool forceRefresh = false,
  }) async {
    return _byId[track.id]!;
  }
}

class _UnplayableHeadResolver extends TrackResolver {
  _UnplayableHeadResolver({
    required super.db,
    required super.catalog,
    required super.sourcePool,
    required super.scorer,
    required super.racer,
    required super.cacheProxy,
    required this.unplayableIds,
  });

  final Set<String> unplayableIds;

  @override
  bool isRecentlyUnplayable(String trackId) => unplayableIds.contains(trackId);
}

class _RecordingPlayTracksHandler implements AnyListenAudioHandler {
  _RecordingPlayTracksHandler(this._delegate);

  final AnyListenAudioHandler _delegate;
  List<MusicTrack>? lastTracks;
  int? lastStartIndex;
  bool? lastSkipKnownUnplayable;
  int? computedQueueStartIndex;

  @override
  PlayerSnapshot get snapshot => _delegate.snapshot;

  @override
  Stream<PlayerSnapshot> get snapshotStream => _delegate.snapshotStream;

  @override
  SoundEffectController get soundEffects => _delegate.soundEffects;

  @override
  Future<void> playTracks(
    List<MusicTrack> tracks, {
    int startIndex = 0,
    String? queueContextId,
    bool skipKnownUnplayable = false,
  }) async {
    lastTracks = tracks;
    lastStartIndex = startIndex;
    lastSkipKnownUnplayable = skipKnownUnplayable;
    final qc = PlaybackQueueController(db: _delegate.db);
    computedQueueStartIndex = qc.playTracks(
      tracks,
      startIndex: startIndex,
      queueContextId: queueContextId,
      skipKnownUnplayable: skipKnownUnplayable,
      isUnplayable: _delegate.resolver.isRecentlyUnplayable,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

MobileAppServices _buildServices({
  required Directory tmpDir,
  required MobileDatabase db,
  required CatalogEngine catalog,
}) {
  final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
  final sourcePool = LxSourcePool(
    loadAsset: (rel) async => rel == 'manifest.json' ? '{"sources":[]}' : '',
  );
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
  final roamEngine = RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog));
  return MobileAppServices(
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
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Commit 2 regressions — Lyrics, Comments, Playlists & Catalog', () {
    test('P0 #6: CatalogEngine.getMusicLyric strips canonical kw: prefix from musicInfo.id',
        () async {
      const bundle = '''
        globalThis.__capturedLyricParams = null;
        globalThis.initOnlineMetadataProvider = (api) => {
          api.registerResourceAction({
            musicLyric: async (params) => {
              globalThis.__capturedLyricParams = params;
              if (String(params.musicInfo.id).includes(':')) {
                throw new Error('Kuwo rid must not contain canonical prefix: ' + params.musicInfo.id);
              }
              return {
                lyric: '[00:01.00]酷我歌词正常返回',
                tlyric: '',
                rlyric: '',
                awlyric: '',
              };
            },
          });
        };
      ''';
      final engine = CatalogEngine(bundleCode: bundle);
      addTearDown(engine.dispose);

      final kwTrack = MusicTrack(
        id: 'kw:228908',
        name: '青花瓷',
        singer: '周杰伦',
        source: 'kw',
        musicId: '228908',
      );
      expect(kwTrack.id, 'kw:228908');

      final lyric = await engine.getMusicLyric(kwTrack);
      expect(lyric, isNotNull);
      expect(lyric!.lines, hasLength(1));
      expect(lyric.lines.first.text, '酷我歌词正常返回');
    });

    test('LyricData.parseLrc handles >3-digit ms, filters //, strips inline tags, parses awlyric, and honors aux offset',
        () {
      const raw = '''
[offset:200]
[00:10.1234]Hello <00:10.50>world
[00:20.00]<0,500>Second <500,500>line
''';
      const tRaw = '''
[offset:0]
[00:10.32]你好世界
[00:20.20]//
''';
      const awRaw = '''
[00:10.123]<0,400>Hello <400,600>world
''';

      final lines = LyricData.parseLrc(raw, tRaw, null, awRaw);
      expect(lines, hasLength(2));
      expect(lines[0].time, const Duration(milliseconds: 10323));
      expect(lines[0].text, 'Hello world');
      // tRaw declares its own [offset:0], so 10320ms matches 10323ms cleanly.
      expect(lines[0].translation, '你好世界');
      expect(lines[0].words, hasLength(2));
      expect(lines[0].words[0].text, 'Hello ');
      expect(lines[0].words[1].text, 'world');

      expect(lines[1].text, 'Second line');
      // NetEase '//' empty-translation marker must be filtered out.
      expect(lines[1].translation, isNull);
      expect(lines[1].words, hasLength(2));

      // Fallback to awlyric when primary lyric has no synced timestamps
      final awOnly = LyricData.parseLrc('纯文本无时间轴', null, null, awRaw);
      expect(awOnly, hasLength(1));
      expect(awOnly.first.text, 'Hello world');
      expect(awOnly.first.words, hasLength(2));
    });

    test('TrackLoadCoordinator.loadMetadataAsync survives queue index drift and fences stale switchGeneration',
        () async {
      final tmpDir = Directory.systemTemp.createTempSync('koda_meta_race_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final completer1 = Completer<LyricData?>();
      final completer2 = Completer<LyricData?>();
      var callCount = 0;

      final resolver = _FakeLyricResolver(
        db: db,
        catalog: CatalogEngine(
          bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};',
        ),
        sourcePool: LxSourcePool(loadAsset: (_) async => ''),
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: AudioCacheProxy(cacheDirPath: tmpDir.path),
        onResolveLyric: (_) {
          callCount++;
          return callCount == 1 ? completer1.future : completer2.future;
        },
      );
      addTearDown(resolver.dispose);

      final fsm = MobilePlaybackFsm();
      final qc = PlaybackQueueController(db: db);
      final t1 = _track(1, picUrl: 'https://example.com/1.jpg');
      final t2 = _track(2, picUrl: 'https://example.com/2.jpg');
      final t3 = _track(3, picUrl: 'https://example.com/3.jpg');
      qc.seedForTest([t1, t2, t3], currentIndex: 2);

      var snap = PlayerSnapshot(
        queue: qc.queue,
        currentIndex: 2,
        isLyricLoading: true,
      );

      final loader = TrackLoadCoordinator(
        db: db,
        resolver: resolver,
        fsm: fsm,
        queueController: qc,
        keepAliveController: PauseKeepAliveController(
          duration: const Duration(minutes: 30),
          onExpired: () {},
        ),
        stateProjector: PlaybackStateProjector(),
        engineReady: () async {},
        getEngine: () => null,
        getSnapshot: () => snap,
        emitSnapshot: (next) => snap = next,
        syncQueue: () {},
        getMediaItem: () => null,
        setMediaItem: (_) {},
        isDisposed: () => false,
      );

      // Case 1: Queue item 0 is removed while lyric for track at index 2 is in flight
      // (current track t3 shifts from index 2 -> index 1).
      final gen1 = fsm.beginTrackSwitch();
      final f1 = loader.loadMetadataAsync(t3, 2, expectedGeneration: gen1);
      qc.removeAt(0);
      expect(qc.currentIndex, 1);
      expect(qc.currentTrack?.id, t3.id);

      completer1.complete(
        LyricData(
          lyric: '[00:01.00]Shifted lyric',
          lines: LyricData.parseLrc('[00:01.00]Shifted lyric'),
        ),
      );
      await f1;
      expect(snap.isLyricLoading, isFalse);
      expect(snap.lyric?.lines.first.text, 'Shifted lyric');

      // Case 2: Newer generation starts -> stale generation resolving null must NOT wipe lyric.
      final gen2 = fsm.beginTrackSwitch();
      final fStale = loader.loadMetadataAsync(t3, 1, expectedGeneration: gen2);
      fsm.beginTrackSwitch(); // supersedes gen2
      completer2.complete(null);
      await fStale;
      expect(snap.lyric?.lines.first.text, 'Shifted lyric');
    });

    test('CommentAggregator throws when all platforms fail so HotCommentsView renders error UI',
        () async {
      const failingBundle = '''
        globalThis.initOnlineMetadataProvider = (api) => {
          api.registerResourceAction({
            musicSearch: async () => { throw new Error('network offline'); },
            musicComment: async () => { throw new Error('network offline'); },
          });
        };
      ''';
      final engine = CatalogEngine(bundleCode: failingBundle);
      addTearDown(engine.dispose);
      final agg = CommentAggregator(
        catalog: engine,
        platforms: const ['wy', 'tx'],
      );
      await expectLater(
        agg.fetchAggregatedHotComments(_track(1)),
        throwsA(isA<Exception>()),
      );
    });

    testWidgets('HotCommentsView shows error state on total failure and resets scroll offset on cached track switch',
        (tester) async {
      // 1. Verify error UI is reachable
      const failingBundle = '''
        globalThis.initOnlineMetadataProvider = (api) => {
          api.registerResourceAction({
            musicSearch: async () => { throw new Error('offline'); },
            musicComment: async () => { throw new Error('offline'); },
          });
        };
      ''';
      final engine = CatalogEngine(bundleCode: failingBundle);
      addTearDown(engine.dispose);
      final failingAgg = CommentAggregator(catalog: engine, platforms: const ['wy']);

      await tester.pumpWidget(
        MaterialApp(
          theme: JournalTheme.light(),
          home: Scaffold(
            body: HotCommentsView(track: _track(1), aggregator: failingAgg),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('热门评论加载失败'), findsOneWidget);

      // 2. Verify scroll position resets to 0 on track switch with cached comments
      List<MusicCommentItem> makeComments(String prefix) => List.generate(
            30,
            (i) => MusicCommentItem(
              id: '${prefix}_$i',
              source: 'wy',
              text: '$prefix comment #$i line with enough height to scroll',
              userName: 'User$i',
              likedCount: 1000 - i,
            ),
          );
      final tA = _track(10);
      final tB = _track(20);
      final cachedAgg = _CachedCommentAggregator({
        tA.id: AggregatedCommentsResult(
          list: makeComments('TrackA'),
          platformCounts: const {'wy': 30},
          fetchedAtMs: DateTime.now().millisecondsSinceEpoch,
        ),
        tB.id: AggregatedCommentsResult(
          list: makeComments('TrackB'),
          platformCounts: const {'wy': 30},
          fetchedAtMs: DateTime.now().millisecondsSinceEpoch,
        ),
      });

      final currentTrack = ValueNotifier<MusicTrack>(tA);
      addTearDown(currentTrack.dispose);

      await tester.pumpWidget(
        MaterialApp(
          theme: JournalTheme.light(),
          home: Scaffold(
            body: ValueListenableBuilder<MusicTrack>(
              valueListenable: currentTrack,
              builder: (_, tr, _) => SizedBox(
                width: 390,
                height: 400,
                child: HotCommentsView(track: tr, aggregator: cachedAgg),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Scroll down Track A comments
      await tester.drag(find.byType(ListView), const Offset(0, -1200));
      await tester.pumpAndSettle();
      final listViewA = tester.widget<ListView>(find.byType(ListView));
      expect(listViewA.controller!.offset, greaterThan(100));

      // Switch to Track B (synchronous cache hit) -> scroll offset must reset to 0
      currentTrack.value = tB;
      await tester.pumpAndSettle();
      final listViewB = tester.widget<ListView>(find.byType(ListView));
      expect(listViewB.controller!.offset, 0.0);
      expect(find.text('TrackB comment #0 line with enough height to scroll'), findsOneWidget);
    });

    test('MusicCommentItem.fromCatalogJson normalizes protocol-relative and http avatars to https',
        () {
      final item1 = MusicCommentItem.fromCatalogJson(
        {
          'id': '1',
          'text': 'nice',
          'userName': 'alice',
          'avatar': '//p1.music.126.net/avatar.jpg',
        },
        'wy',
      );
      expect(item1?.avatar, isNotNull);
      expect(item1!.avatar!.startsWith('https://p1.music.126.net/avatar.jpg'), isTrue);

      final item2 = MusicCommentItem.fromCatalogJson(
        {
          'id': '2',
          'text': 'great',
          'userName': 'bob',
          'avatar': 'http://y.gtimg.cn/music/photo/a.jpg',
        },
        'tx',
      );
      expect(item2?.avatar, 'https://y.gtimg.cn/music/photo/a.jpg');
    });

    test('P0 #12: CatalogEngine.getTopSongsDetail isolates limit: 3 preview from limit: 50 full chart',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const bundle = '''
        globalThis.initOnlineMetadataProvider = (api) => {
          api.registerResourceAction({
            topSongsDetail: async ({ limit }) => {
              const count = Number(limit) || 50;
              const list = [];
              for (let i = 1; i <= count; i++) {
                list.push({
                  id: 'tx_' + i,
                  name: 'QQ Hit ' + i,
                  singer: 'Singer ' + i,
                  meta: {
                    source: 'tx',
                    musicId: 'mid_' + i,
                    picUrl: 'https://y.gtimg.cn/music/photo_new/T002R500x500M000mid' + i + '.jpg',
                  },
                });
              }
              return { list, total: 100 };
            },
          });
        };
      ''';
      final engine = CatalogEngine(bundleCode: bundle, db: db);
      addTearDown(engine.dispose);

      // Simulate ChartsScreen/DiscoverScreen preview request (limit: 3)
      final preview = await engine.getTopSongsDetail(
        source: 'tx',
        boardId: '26',
        limit: 3,
      );
      expect(preview, hasLength(3));
      // Preview must NOT pollute SQLite snapshot
      expect(db.getCatalogSnapshot('topSongsDetail::tx::26::1'), isNull);

      // Opening full chart (default limit: 50) MUST fetch full 50 tracks, not hit the 3-track cache
      final full = await engine.getTopSongsDetail(
        source: 'tx',
        boardId: '26',
      );
      expect(full, hasLength(50));
      // Subsequent preview reuses full memory cache cleanly
      final preview2 = await engine.getTopSongsDetail(
        source: 'tx',
        boardId: '26',
        limit: 3,
      );
      expect(preview2, hasLength(3));
    });

    testWidgets('P0 #12: CollectionDetailPage stale-while-revalidate upgrades truncated initialTracks and paginates page 2',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('koda_col_swr_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final catalog = CatalogEngine(
        bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};',
        db: db,
      );
      addTearDown(catalog.dispose);
      final services = _buildServices(tmpDir: tmpDir, db: db, catalog: catalog);
      await services.sourcePool.init();
      addTearDown(services.resolver.dispose);

      final seeded = List.generate(3, (i) => _track(i + 1));
      final page1 = List.generate(26, (i) => _track(i + 1));
      final page2 = List.generate(4, (i) => _track(27 + i));

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: CollectionDetailPage(
              title: '热门歌单',
              initialTracks: seeded,
              songlistSummary: const SonglistSummary(
                id: 'sl_1',
                name: '热门歌单',
                source: 'wy',
                total: 30,
              ),
              loader: () async => page1,
              pageLoader: (page, forceRefresh) async => page == 1 ? page1 : page2,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Upgraded from 3 seeded tracks to full 26 page-1 tracks!
      expect(find.text('播放全部 (26)'), findsOneWidget);

      // Scroll to bottom and tap "加载更多歌曲" to load page 2 -> 30 tracks total
      await tester.scrollUntilVisible(find.text('加载更多歌曲'), 400);
      await tester.tap(find.text('加载更多歌曲'));
      await tester.pumpAndSettle();

      expect(find.text('加载更多歌曲'), findsNothing);
      await tester.scrollUntilVisible(find.text('Song 30'), 400);
      expect(find.text('Song 30'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('播放全部 (30)'), -600);
      expect(find.text('播放全部 (30)'), findsOneWidget);
    });

    testWidgets('SonglistsScreen hides load-more when exhausted and guards stale sort responses',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('koda_sl_race_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const bundle = '''
        globalThis.initOnlineMetadataProvider = (api) => {
          api.registerResourceAction({
            songlistSorts: async () => [
              { id: '5', name: '推荐' },
              { id: '6', name: '最热' },
            ],
            songlistTags: async () => ({ hotTags: [], tags: [] }),
            songlist: async ({ sort, page }) => {
              if (page > 1) return { list: [], total: 1, limit: 24, page };
              return {
                list: [
                  {
                    id: 'sl_' + sort + '_1',
                    name: '歌单_' + sort,
                    author: 'tester',
                    img: '',
                  },
                ],
                total: 1,
                limit: 24,
                page,
              };
            },
          });
        };
      ''';
      final catalog = CatalogEngine(bundleCode: bundle, db: db);
      addTearDown(catalog.dispose);
      await catalog.init();
      final services = _buildServices(tmpDir: tmpDir, db: db, catalog: catalog);
      await services.sourcePool.init();
      addTearDown(services.resolver.dispose);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: const SonglistsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('歌单_5'), findsOneWidget);
      expect(find.text('加载更多歌单'), findsOneWidget);

      // Tapping load more when page 2 is empty hides the button instead of looping forever
      await tester.tap(find.text('加载更多歌单'));
      await tester.pumpAndSettle();
      expect(find.text('加载更多歌单'), findsNothing);
    });

    test('MobileDatabase getPlaylists cover projection, collision-safe createPlaylist, sparse movePlaylistTrack, and Queue reorder rebalance sync',
        () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      // Rapid createPlaylist calls in same millisecond must not collide
      final p1 = db.createPlaylist('List A');
      final p2 = db.createPlaylist('List B');
      expect(p1.id, isNot(p2.id));

      final t1 = _track(1, picUrl: 'https://example.com/cover1.jpg');
      final t2 = _track(2, picUrl: 'https://example.com/cover2.jpg');
      final t3 = _track(3, picUrl: 'https://example.com/cover3.jpg');
      db.addTrackToPlaylist(p1.id, t1);
      db.addTrackToPlaylist(p1.id, t2);
      db.addTrackToPlaylist(p1.id, t3);

      // getPlaylists projects first track coverUrl directly without extra queries
      final loaded = db.getPlaylists().firstWhere((p) => p.id == p1.id);
      expect(loaded.coverUrl, 'https://example.com/cover1.jpg');

      // Sparse movePlaylistTrack moves index 2 -> index 0 (becomes first)
      db.movePlaylistTrack(p1.id, 2, 0);
      final ordered = db.getPlaylistTracks(p1.id);
      expect(ordered.map((t) => t.id).toList(), [t3.id, t1.id, t2.id]);
      final updatedPlaylist = db.getPlaylists().firstWhere((p) => p.id == p1.id);
      expect(updatedPlaylist.coverUrl, 'https://example.com/cover3.jpg');

      // PlaybackQueueController.reorder keeps SQLite and in-memory positions synchronized
      final qc = PlaybackQueueController(db: db);
      qc.playTracks([t1, t2, t3], startIndex: 0);
      qc.reorder(2, 0);
      expect(qc.queue.map((t) => t.id).toList(), [t3.id, t1.id, t2.id]);
      expect(db.getPlayQueue().map((t) => t.id).toList(), [t3.id, t1.id, t2.id]);
    });

    test('NetEaseLyricsView.computeActiveIndex O(log N) binary search matches expected indices',
        () {
      final lines = [
        const LyricLine(time: Duration(seconds: 5), text: 'L0'),
        const LyricLine(time: Duration(seconds: 12), text: 'L1'),
        const LyricLine(time: Duration(seconds: 25), text: 'L2'),
      ];
      expect(NetEaseLyricsView.computeActiveIndex(lines, Duration.zero), 0);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 5)), 0);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 11)), 0);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 12)), 1);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 24)), 1);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 25)), 2);
      expect(NetEaseLyricsView.computeActiveIndex(lines, const Duration(seconds: 99)), 2);
    });

    testWidgets('NetEaseLyricsView._playFocusedLine holds target line active while seek is pending without bouncing back',
        (tester) async {
      final lines = List.generate(
        20,
        (i) => LyricLine(
          time: Duration(seconds: (i + 1) * 5),
          text: 'Lyric line #$i',
        ),
      );
      final lyric = LyricData(
        lyric: lines.map((l) => '[00:${l.time.inSeconds.toString().padLeft(2, '0')}.00]${l.text}').join('\n'),
        lines: lines,
      );
      final position = ValueNotifier<Duration>(const Duration(seconds: 5));
      addTearDown(position.dispose);
      final seekCompleter = Completer<void>();
      Duration? seekTarget;

      await tester.pumpWidget(
        MaterialApp(
          theme: JournalTheme.light(),
          home: Scaffold(
            body: ValueListenableBuilder<Duration>(
              valueListenable: position,
              builder: (_, pos, _) => SizedBox(
                width: 390,
                height: 400,
                child: NetEaseLyricsView(
                  lyric: lyric,
                  position: pos,
                  onSeekAndPlay: (target) {
                    seekTarget = target;
                    return seekCompleter.future;
                  },
                  onTapBackground: () {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // Drag down to focus a later line and tap the right-hand play button
      await tester.drag(find.byType(SingleChildScrollView), const Offset(0, -320));
      await tester.pump();
      await tester.tap(find.byIcon(Icons.play_arrow_rounded));
      await tester.pump();

      expect(seekTarget, isNotNull);
      expect(seekTarget!.inSeconds, greaterThan(5));

      // Even though position hasn't updated yet (still 5s), tapping play must NOT
      // snap the scroll offset back to 0.0 (line 0).
      final scroll = tester.widget<SingleChildScrollView>(
        find.byType(SingleChildScrollView),
      );
      expect(scroll.controller!.offset, greaterThan(50));

      // Complete the seek and advance position to target
      seekCompleter.complete();
      position.value = seekTarget!;
      await tester.pumpAndSettle();
    });

    testWidgets(
      'CollectionDetailPage Play All starts at index 0 with skipKnownUnplayable=false even when track 0/1 are marked unplayable',
      (tester) async {
        final tmpDir = Directory.systemTemp.createTempSync('koda_play_all_idx0_');
        addTearDown(() => tmpDir.deleteSync(recursive: true));
        final db = MobileDatabase.open(':memory:');
        addTearDown(db.close);

        final catalog = CatalogEngine(
          bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};',
          db: db,
        );
        addTearDown(catalog.dispose);
        final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
        final sourcePool = LxSourcePool(
          loadAsset: (rel) async => rel == 'manifest.json' ? '{"sources":[]}' : '',
        );
        await sourcePool.init();
        final scorer = SourceScorer(db: db);
        final racer = SourceRacer();
        final tracks = [_track(1), _track(2), _track(3), _track(4)];
        final resolver = _UnplayableHeadResolver(
          db: db,
          catalog: catalog,
          sourcePool: sourcePool,
          scorer: scorer,
          racer: racer,
          cacheProxy: cacheProxy,
          unplayableIds: {tracks[0].id, tracks[1].id},
        );
        addTearDown(resolver.dispose);
        final baseHandler = AnyListenAudioHandler(db: db, resolver: resolver);
        final handler = _RecordingPlayTracksHandler(baseHandler);
        final services = MobileAppServices(
          db: db,
          catalog: catalog,
          sourcePool: sourcePool,
          scorer: scorer,
          racer: racer,
          cacheProxy: cacheProxy,
          resolver: resolver,
          audioHandler: handler,
          roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [mobileServicesProvider.overrideWithValue(services)],
            child: MaterialApp(
              theme: JournalTheme.light(),
              home: CollectionDetailPage(
                title: 'Taylor Swift Playlist',
                initialTracks: tracks,
                loader: () async => tracks,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final playAllFinder = find.text('播放全部 (4)');
        expect(playAllFinder, findsOneWidget);
        await tester.tap(playAllFinder);
        await tester.pump();

        expect(handler.lastTracks?.map((t) => t.id).toList(), tracks.map((t) => t.id).toList());
        expect(handler.lastStartIndex, 0);
        expect(handler.lastSkipKnownUnplayable, isFalse);
        expect(handler.computedQueueStartIndex, 0);
      },
    );
  });
}
