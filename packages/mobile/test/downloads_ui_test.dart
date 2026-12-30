import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/download/download_service.dart';
import 'package:any_listen_mobile/core/download/download_store.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/network_probe.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/sound_effect_controller.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/downloads/downloaded_collection_detail_page.dart';
import 'package:any_listen_mobile/features/downloads/downloads_screen.dart';
import 'package:any_listen_mobile/features/library/library_screen.dart';
import 'package:any_listen_mobile/features/player_sheet/play_detail_sheet.dart';
import 'package:any_listen_mobile/features/widgets/cover_art_image.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:any_listen_mobile/theme/skin_background_shell.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

final Uint8List _kTinyPng = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

class _RecordingAudioHandler implements AnyListenAudioHandler {
  _RecordingAudioHandler(this._delegate);

  final AnyListenAudioHandler _delegate;
  final List<({List<MusicTrack> tracks, int startIndex})> playCalls = [];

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
    playCalls.add((tracks: List<MusicTrack>.from(tracks), startIndex: startIndex));
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _TestEnv {
  _TestEnv({
    required this.tmpDir,
    required this.db,
    required this.store,
    required this.networkProbe,
    required this.downloadService,
    required this.audioHandler,
    required this.services,
  });

  final Directory tmpDir;
  final MobileDatabase db;
  final DownloadStore store;
  final NetworkProbeService networkProbe;
  final DownloadService downloadService;
  final _RecordingAudioHandler audioHandler;
  final MobileAppServices services;

  static Future<_TestEnv> create({
    DownloadAudioResolver? resolveAudioStream,
  }) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_dl_ui_');
    final db = MobileDatabase.open(':memory:');
    final store = DownloadStore(
      db: db,
      downloadsRootDir: Directory('${tmpDir.path}/downloads'),
    );
    final cacheProxy = AudioCacheProxy(cacheDirPath: '${tmpDir.path}/cache');
    final networkProbe = NetworkProbeService(useNativeChannel: false);
    final downloadService = DownloadService(
      store: store,
      db: db,
      cacheProxy: cacheProxy,
      networkProbe: networkProbe,
      resolveAudioStream: resolveAudioStream ?? (_, _, _) async => null,
      getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
      retryDelay: const Duration(milliseconds: 50),
    );
    await downloadService.init();

    final catalog = CatalogEngine(
      bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};',
    );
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
      downloadStore: store,
      networkProbe: networkProbe,
    );
    final handler = _RecordingAudioHandler(
      AnyListenAudioHandler(db: db, resolver: resolver),
    );
    final roamEngine = RoamEngine(
      db: db,
      graphClient: WyGraphClient(catalog: catalog),
    );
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
      downloadStore: store,
      downloadService: downloadService,
      networkProbe: networkProbe,
    );

    return _TestEnv(
      tmpDir: tmpDir,
      db: db,
      store: store,
      networkProbe: networkProbe,
      downloadService: downloadService,
      audioHandler: handler,
      services: services,
    );
  }

  Future<void> dispose() async {
    await downloadService.dispose();
    networkProbe.dispose();
    db.close();
    if (tmpDir.existsSync()) {
      tmpDir.deleteSync(recursive: true);
    }
  }

  int _seedClock = 1700000000000;

  DownloadedTrackRecord seedTrack(
    MusicTrack track, {
    required String actualQuality,
    bool isSingle = false,
    bool withCover = false,
    int audioSizeBytes = 2 * 1024 * 1024,
  }) {
    store.audioDir.createSync(recursive: true);
    final key = '${track.source}_${track.musicId}_$actualQuality.mp3';
    store.audioFileFor(key).writeAsBytesSync(Uint8List(1024), flush: true);

    String? coverFileKey;
    if (withCover) {
      store.coversDir.createSync(recursive: true);
      coverFileKey = '${track.source}_${track.musicId}.png';
      store.coverFileFor(coverFileKey).writeAsBytesSync(_kTinyPng, flush: true);
    }

    final now = _seedClock++;
    final record = DownloadedTrackRecord(
      trackKey: buildTrackKey(track),
      musicId: track.musicId,
      source: track.source,
      name: track.name,
      singer: track.singer,
      albumName: track.albumName,
      interval: track.interval,
      trackJson: jsonEncode(track.toJson()),
      isSingle: isSingle,
      requestedQuality: actualQuality,
      actualQuality: actualQuality,
      audioFileKey: key,
      audioExt: actualQuality.startsWith('flac') ? 'flac' : 'mp3',
      audioSizeBytes: audioSizeBytes,
      coverFileKey: coverFileKey,
      coverUrl: track.picUrl,
      singleAddedAt: isSingle ? now : null,
      downloadedAt: now,
      updatedAt: now,
    );
    store.upsertDownloadedTrack(record);
    return record;
  }

  String seedCollectionCover(String fileKey) {
    store.coversDir.createSync(recursive: true);
    store.coverFileFor(fileKey).writeAsBytesSync(_kTinyPng, flush: true);
    return fileKey;
  }

  void seedTask(
    MusicTrack track, {
    required DownloadTaskStatus status,
    String requestedQuality = 'flac',
    bool targetSingle = false,
    List<String> targetCollections = const [],
    int progressBytes = 0,
    int totalBytes = 0,
    String? errorMessage,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    store.upsertTask(
      DownloadTaskRecord(
        taskId: 'task_${track.musicId}',
        trackKey: buildTrackKey(track),
        musicId: track.musicId,
        source: track.source,
        name: track.name,
        singer: track.singer,
        trackJson: jsonEncode(track.toJson()),
        requestedQuality: requestedQuality,
        targetSingle: targetSingle,
        targetCollections: targetCollections,
        status: status,
        progressBytes: progressBytes,
        totalBytes: totalBytes,
        errorMessage: errorMessage,
        createdAt: now,
        updatedAt: now,
      ),
    );
  }
}

MusicTrack _track(
  String id,
  String name, {
  String singer = '周杰伦',
  String source = 'wy',
  String albumName = '',
  String? interval,
}) {
  return MusicTrack(
    id: '${source}_$id',
    name: name,
    singer: singer,
    source: source,
    musicId: id,
    albumName: albumName,
    interval: interval,
    picUrl: 'https://p2.music.126.net/test/$id.jpg',
  );
}

Widget _wrapApp(MobileAppServices services, Widget home) {
  return ProviderScope(
    overrides: [mobileServicesProvider.overrideWithValue(services)],
    child: MaterialApp(
      theme: JournalTheme.light(),
      home: SkinBackgroundShell(child: home),
    ),
  );
}

void main() {
  testWidgets(
      'LibraryScreen shows My Downloads card with counts, size, active ring, love offline badge, and opens DownloadsScreen',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final single = _track('101', '晴天', albumName: '叶惠美', interval: '04:29');
    final playlistOnly = _track('202', '歌单专属曲目', singer: '陈奕迅');
    final loveTrack = _track('303', '七里香');
    final active1 = _track('401', '活跃下载1');
    final active2 = _track('402', '活跃下载2');

    env.seedTrack(
      single,
      actualQuality: 'flac',
      isSingle: true,
      withCover: true,
      audioSizeBytes: 5 * 1024 * 1024,
    );
    env.seedTrack(
      playlistOnly,
      actualQuality: '320k',
      isSingle: false,
      audioSizeBytes: 3 * 1024 * 1024,
    );
    env.db.addTrackToPlaylist('love', loveTrack);

    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'user:love',
        kind: 'user',
        sourceListId: 'love',
        name: '我喜欢的音乐',
        preferredQuality: 'flac',
        autoSync: true,
        totalCount: 1,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'user:love',
          trackKey: buildTrackKey(playlistOnly),
          position: 0,
          trackJson: jsonEncode(playlistOnly.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
      ],
    );
    env.seedTask(
      active1,
      status: DownloadTaskStatus.downloading,
      progressBytes: 512 * 1024,
      totalBytes: 1024 * 1024,
    );
    env.seedTask(
      active2,
      status: DownloadTaskStatus.queued,
    );
    env.downloadService.setWifiOnly(false);

    await tester.pumpWidget(_wrapApp(env.services, const LibraryScreen()));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.text('已离线同步'), findsOneWidget);
    expect(find.text('我的下载'), findsOneWidget);
    expect(find.textContaining('1 单曲 · 1 歌单'), findsOneWidget);
    expect(find.textContaining('8.0 MB'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    await tester.tap(find.text('我的下载'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.byType(DownloadsScreen), findsOneWidget);
    expect(find.text('单曲 (1)'), findsOneWidget);
    expect(find.text('歌单 (1)'), findsOneWidget);
    expect(find.textContaining('下载中 (2)'), findsOneWidget);
  });

  testWidgets(
      'DownloadsScreen strictly separates singles, playlists, and queue tabs with search, delete, and queue controls',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final singleA = _track('101', '晴天', singer: '周杰伦');
    final singleB = _track('102', '十年', singer: '陈奕迅');
    final playlistOnly = _track('201', '红豆', singer: '王菲');
    final queuedTrack = _track('301', '夜曲', singer: '周杰伦');
    final pausedTrack = _track('302', '花海', singer: '周杰伦');
    final failedTrack = _track('303', '稻香', singer: '周杰伦');

    env.seedTrack(singleA, actualQuality: 'flac', isSingle: true, withCover: true);
    env.seedTrack(singleB, actualQuality: '320k', isSingle: true);
    env.seedTrack(playlistOnly, actualQuality: '320k', isSingle: false);

    final now = DateTime.now().millisecondsSinceEpoch;
    final colCoverKey = env.seedCollectionCover('col_online_1.png');
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'online:wy:888',
        kind: 'online',
        sourceListId: '888',
        sourcePlatform: 'wy',
        name: '华语经典精选',
        author: '编辑精选',
        coverFileKey: colCoverKey,
        preferredQuality: '320k',
        autoSync: false,
        totalCount: 2,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:888',
          trackKey: buildTrackKey(playlistOnly),
          position: 0,
          trackJson: jsonEncode(playlistOnly.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:888',
          trackKey: buildTrackKey(failedTrack),
          position: 1,
          trackJson: jsonEncode(failedTrack.toJson()),
          status: DownloadTaskStatus.failed,
          addedAt: now,
        ),
      ],
    );

    env.seedTask(
      queuedTrack,
      status: DownloadTaskStatus.downloading,
      requestedQuality: 'flac',
      progressBytes: 2 * 1024 * 1024,
      totalBytes: 4 * 1024 * 1024,
    );
    env.seedTask(
      pausedTrack,
      status: DownloadTaskStatus.paused,
      requestedQuality: '320k',
    );
    env.seedTask(
      failedTrack,
      status: DownloadTaskStatus.failed,
      requestedQuality: 'flac',
      targetCollections: const ['online:wy:888'],
      errorMessage: '暂无可用音源',
    );
    env.downloadService.setWifiOnly(false);

    await tester.pumpWidget(_wrapApp(env.services, const DownloadsScreen()));
    await tester.pumpAndSettle();

    // Singles tab strictly excludes playlist-only tracks
    expect(find.text('晴天'), findsOneWidget);
    expect(find.text('十年'), findsOneWidget);
    expect(find.text('红豆'), findsNothing);
    expect(find.text('FLAC'), findsOneWidget);
    expect(find.text('320k'), findsOneWidget);

    // Search filters singles
    await tester.enterText(find.byType(TextField), '十年');
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: find.byType(ListView), matching: find.text('十年')),
      findsOneWidget,
    );
    expect(find.text('晴天'), findsNothing);

    // Clear search and tap Play All (ordered newest-added first by DownloadStore)
    await tester.enterText(find.byType(TextField), '');
    await tester.pumpAndSettle();
    await tester.tap(find.text('播放全部'));
    await tester.pump();
    expect(env.audioHandler.playCalls.length, 1);
    expect(env.audioHandler.playCalls.first.tracks.map((t) => t.musicId), ['102', '101']);

    // Right-side row button is Play (not Delete); tapping it plays inline without opening PlayDetailSheet
    expect(find.byTooltip('删除下载'), findsNothing);
    expect(find.byTooltip('播放'), findsNWidgets(2));
    await tester.tap(find.byTooltip('播放').last);
    await tester.pump();
    expect(env.audioHandler.playCalls.length, 2);
    expect(env.audioHandler.playCalls.last.startIndex, 1);
    expect(find.byType(PlayDetailSheet), findsNothing);

    // Tapping a song row plays it AND opens PlayDetailSheet
    await tester.tap(find.text('晴天'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    expect(env.audioHandler.playCalls.length, 3);
    expect(find.byType(PlayDetailSheet), findsOneWidget);
    Navigator.of(tester.element(find.byType(PlayDetailSheet))).pop();
    await tester.pumpAndSettle();

    // Multi-select delete from top-right AppBar button
    await tester.tap(find.byTooltip('多选删除'));
    await tester.pumpAndSettle();
    expect(find.text('已选 0 项'), findsOneWidget);
    await tester.tap(find.text('十年'));
    await tester.pumpAndSettle();
    expect(find.text('已选 1 项'), findsOneWidget);
    await tester.tap(find.text('删除 (1)'));
    await tester.pumpAndSettle();
    expect(find.text('删除已下载单曲'), findsOneWidget);
    await tester.tap(find.text('删除'));
    await tester.pumpAndSettle();
    expect(find.text('十年'), findsNothing);
    expect(find.text('晴天'), findsOneWidget);
    expect(find.text('单曲 (1)'), findsOneWidget);
    // Playlist-only track remains intact
    expect(env.store.getDownloadedTrack(buildTrackKey(playlistOnly)), isNotNull);

    // Switch to Playlists tab and verify tapping opens DownloadedCollectionDetailPage
    await tester.tap(find.text('歌单 (1)'));
    await tester.pumpAndSettle();
    expect(find.text('华语经典精选'), findsOneWidget);
    expect(find.text('在线快照'), findsOneWidget);
    expect(find.textContaining('1/2 首'), findsOneWidget);
    expect(
      tester
          .widgetList<CoverArtImage>(find.byType(CoverArtImage))
          .any((w) => w.localFilePath != null && w.localFilePath!.contains('col_online_1.png')),
      isTrue,
    );
    await tester.tap(find.text('华语经典精选'));
    await tester.pumpAndSettle();
    expect(find.byType(DownloadedCollectionDetailPage), findsOneWidget);
    Navigator.of(tester.element(find.byType(DownloadedCollectionDetailPage))).pop();
    await tester.pumpAndSettle();

    // Switch to Queue tab (verify CoverArtImage is rendered on task cards too)
    await tester.tap(find.textContaining('下载中 (3)'));
    await tester.pumpAndSettle();
    expect(find.text('全部暂停'), findsOneWidget);
    expect(find.text('全部继续'), findsOneWidget);
    expect(find.text('重试失败'), findsOneWidget);
    expect(find.text('夜曲'), findsOneWidget);
    expect(find.text('花海'), findsOneWidget);
    expect(find.text('稻香'), findsOneWidget);
    expect(find.text('暂无可用音源'), findsOneWidget);
    expect(find.textContaining('50%'), findsOneWidget);
    expect(find.byType(CoverArtImage), findsNWidgets(3));

    // Per-task pause button pauses downloading task
    await tester.tap(find.byTooltip('暂停'));
    await tester.pumpAndSettle();
    final updatedQueued =
        env.store.listTasks().firstWhere((t) => t.musicId == '301');
    expect(updatedQueued.status, DownloadTaskStatus.paused);

    // Retry failed button re-queues failed task
    await tester.tap(find.text('重试失败'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    final updatedFailed =
        env.store.listTasks().firstWhere((t) => t.musicId == '303');
    expect(updatedFailed.status, isNot(DownloadTaskStatus.failed));
  });

  testWidgets(
      'DownloadedCollectionDetailPage plays only completed tracks offline, retries failed, and detaches snapshot tracks',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final ok1 = _track('11', '已完成曲目一', singer: '林俊杰');
    final failed = _track('12', '失败曲目', singer: '林俊杰');
    final ok2 = _track('13', '已完成曲目二', singer: '林俊杰');

    env.seedTrack(ok1, actualQuality: 'flac', withCover: true);
    env.seedTrack(ok2, actualQuality: '320k');

    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'online:wy:999',
        kind: 'online',
        sourceListId: '999',
        sourcePlatform: 'wy',
        name: '离线快照测试歌单',
        author: '测试作者',
        preferredQuality: 'flac',
        autoSync: false,
        totalCount: 3,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:999',
          trackKey: buildTrackKey(ok1),
          position: 0,
          trackJson: jsonEncode(ok1.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:999',
          trackKey: buildTrackKey(failed),
          position: 1,
          trackJson: jsonEncode(failed.toJson()),
          status: DownloadTaskStatus.failed,
          addedAt: now,
        ),
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:999',
          trackKey: buildTrackKey(ok2),
          position: 2,
          trackJson: jsonEncode(ok2.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
      ],
    );
    env.seedTask(
      failed,
      status: DownloadTaskStatus.failed,
      targetCollections: const ['online:wy:999'],
      errorMessage: '网络超时',
    );
    env.downloadService.setWifiOnly(false);

    await tester.pumpWidget(
      _wrapApp(
        env.services,
        const DownloadedCollectionDetailPage(collectionId: 'online:wy:999'),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('离线快照测试歌单'), findsWidgets);
    expect(find.text('在线快照'), findsOneWidget);
    expect(find.text('下载失败'), findsOneWidget);
    expect(find.text('1 首失败'), findsOneWidget);

    // Management actions & multi-select are collapsed out of the header/AppBar into the top-right manage sheet
    expect(find.text('同步更新'), findsNothing);
    expect(find.text('管理音质'), findsNothing);
    expect(find.text('管理音质 / 同步'), findsNothing);
    expect(find.text('重试失败 (1)'), findsNothing);
    expect(find.byTooltip('多选删除'), findsNothing);
    expect(find.byType(Badge), findsNothing);

    // Play All skips the failed track and plays only completed tracks
    await tester.tap(find.text('播放全部'));
    await tester.pump();
    expect(env.audioHandler.playCalls.length, 1);
    expect(env.audioHandler.playCalls.first.tracks.map((t) => t.musicId), ['11', '13']);

    // Open top-right management sheet and verify collapsed actions + retry failed
    await tester.tap(find.byTooltip('歌单管理'));
    await tester.pumpAndSettle();
    expect(find.text('管理音质'), findsOneWidget);
    expect(find.text('同步更新'), findsOneWidget);
    expect(find.text('重试失败 (1)'), findsOneWidget);
    expect(find.text('多选删除'), findsOneWidget);
    expect(find.text('补全缺失封面'), findsNothing);
    expect(find.text('删除离线歌单'), findsNothing);

    // Retry Failed inside management sheet re-queues failed track
    await tester.tap(find.text('重试失败 (1)'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    final colTracksAfterRetry = env.store.getCollectionTracks('online:wy:999');
    final retriedRow = colTracksAfterRetry.firstWhere((r) => r.trackKey == buildTrackKey(failed));
    expect(retriedRow.status, isNot(DownloadTaskStatus.failed));

    // Right-side row button is Play (not Detach); tapping a completed row opens PlayDetailSheet
    expect(find.byTooltip('从歌单移除'), findsNothing);
    expect(find.byTooltip('播放'), findsNWidgets(2));
    await tester.tap(find.text('已完成曲目一'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    expect(env.audioHandler.playCalls.length, 2);
    expect(find.byType(PlayDetailSheet), findsOneWidget);
    Navigator.of(tester.element(find.byType(PlayDetailSheet))).pop();
    await tester.pumpAndSettle();

    // Multi-select remove track from non-autoSync snapshot playlist via top-right manage sheet
    await tester.tap(find.byTooltip('歌单管理'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('多选删除'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('已完成曲目一'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('删除 (1)'));
    await tester.pumpAndSettle();
    expect(find.text('从离线歌单移除'), findsOneWidget);
    await tester.tap(find.text('删除'));
    await tester.pumpAndSettle();
    expect(find.text('已完成曲目一'), findsNothing);
    expect(env.store.getCollectionTracks('online:wy:999').length, 2);
  });

  testWidgets(
      'DownloadedCollectionDetailPage hides single-track detach button for autoSync playlists',
      (tester) async {
    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    final track = _track('55', '自动同步曲目');
    env.seedTrack(track, actualQuality: '320k');
    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'user:custom_1',
        kind: 'user',
        sourceListId: 'custom_1',
        name: '我的同步歌单',
        preferredQuality: '320k',
        autoSync: true,
        totalCount: 1,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'user:custom_1',
          trackKey: buildTrackKey(track),
          position: 0,
          trackJson: jsonEncode(track.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
      ],
    );
    env.downloadService.setWifiOnly(false);

    await tester.pumpWidget(
      _wrapApp(
        env.services,
        const DownloadedCollectionDetailPage(collectionId: 'user:custom_1'),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('自动同步'), findsOneWidget);
    expect(find.text('同步更新'), findsNothing);
    expect(find.text('管理音质'), findsNothing);
    expect(find.byTooltip('多选删除'), findsNothing);

    // Top-right management sheet shows autoSync options and hides snapshot-only / removed options
    await tester.tap(find.byTooltip('歌单管理'));
    await tester.pumpAndSettle();
    expect(find.text('管理音质'), findsOneWidget);
    expect(find.text('补全缺失封面'), findsNothing);
    expect(find.text('关闭离线同步并删除'), findsNothing);
    expect(find.text('删除离线歌单'), findsNothing);
    expect(find.text('同步更新'), findsNothing);
    expect(find.text('多选删除'), findsNothing);
  });

  testWidgets(
      'DownloadsScreen queue tab supports waiting_wifi, resume all, pause all, and collection deletion',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final wifiTrack = _track('601', '等待无线曲目');
    final queuedTrack = _track('602', '排队曲目');
    env.seedTrack(_track('603', '歌单曲目'), actualQuality: '128k');
    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'chart:wy:1',
        kind: 'chart',
        sourceListId: '1',
        sourcePlatform: 'wy',
        name: '飙升榜快照',
        preferredQuality: '128k',
        autoSync: false,
        totalCount: 1,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'chart:wy:1',
          trackKey: 'wy:603',
          position: 0,
          trackJson: jsonEncode(_track('603', '歌单曲目').toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
      ],
    );
    env.seedTask(wifiTrack, status: DownloadTaskStatus.waitingWifi);
    env.seedTask(queuedTrack, status: DownloadTaskStatus.queued);
    env.networkProbe.applyNativeStatus({
      'transport': 'cellular',
      'isMetered': true,
      'isConnected': true,
    });
    env.downloadService.setWifiOnly(true);

    await tester.pumpWidget(
      _wrapApp(env.services, const DownloadsScreen(initialTabIndex: 1)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    // Delete chart collection via top-right multi-select mode with confirmation
    expect(find.text('榜单快照'), findsOneWidget);
    await tester.tap(find.byTooltip('多选删除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.text('飙升榜快照'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.text('删除 (1)'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('删除已下载歌单'), findsOneWidget);
    await tester.tap(find.text('删除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('歌单 (0)'), findsOneWidget);
    expect(find.text('暂无已下载歌单'), findsOneWidget);

    // Switch to Queue tab (pump past TabBarView's 300ms slide animation)
    await tester.tap(find.textContaining('下载中 (2)'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('等待 Wi-Fi'), findsNWidgets(2));
    expect(find.byTooltip('流量继续'), findsNWidgets(2));

    // Tap per-task cellular override on first task
    await tester.tap(find.byTooltip('流量继续').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(
      env.store.listTasks().any((t) => t.allowCellular && t.status != DownloadTaskStatus.waitingWifi),
      isTrue,
    );

    // Pause all pauses active/pending tasks
    await tester.tap(find.text('全部暂停'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(
      env.store.listTasks().every((t) => t.status == DownloadTaskStatus.paused),
      isTrue,
    );

    // Resume all resumes paused tasks (no longer paused)
    await tester.tap(find.text('全部继续'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    expect(
      env.store.listTasks().any((t) => t.status == DownloadTaskStatus.paused),
      isFalse,
    );
  });

  testWidgets(
      'Queue tab does not flip allowCellular when completely offline under wifiOnly',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final wifiTrack = _track('701', '离线等待曲目');
    env.seedTask(wifiTrack, status: DownloadTaskStatus.waitingWifi);
    env.networkProbe.applyNativeStatus({
      'transport': 'offline',
      'isMetered': false,
      'isConnected': false,
    });
    env.downloadService.setWifiOnly(true);

    await tester.pumpWidget(
      _wrapApp(env.services, const DownloadsScreen(initialTabIndex: 2)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    // Resume all while offline keeps allowCellular=false and waitingWifi
    await tester.tap(find.text('全部继续'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    final afterAll = env.store.listTasks().single;
    expect(afterAll.allowCellular, isFalse);
    expect(afterAll.status, DownloadTaskStatus.waitingWifi);
    expect(find.text('当前处于离线状态，联网后将自动继续'), findsOneWidget);

    // Per-task waitingWifi resume while offline also keeps allowCellular=false
    await tester.tap(find.byTooltip('流量继续'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    final afterSingle = env.store.listTasks().single;
    expect(afterSingle.allowCellular, isFalse);
    expect(afterSingle.status, DownloadTaskStatus.waitingWifi);
  });

  test('retryCollectionFailed merges collectionId into existing unlinked failed task',
      () async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    final sharedTrack = _track('801', '跨列表失败曲目');
    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'online:wy:801col',
        kind: 'online',
        sourceListId: '801col',
        sourcePlatform: 'wy',
        name: '重试关联测试歌单',
        preferredQuality: 'flac',
        autoSync: false,
        totalCount: 1,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:801col',
          trackKey: buildTrackKey(sharedTrack),
          position: 0,
          trackJson: jsonEncode(sharedTrack.toJson()),
          status: DownloadTaskStatus.failed,
          addedAt: now,
        ),
      ],
    );
    // Existing failed task only targeted singles (missing collectionId)
    env.seedTask(
      sharedTrack,
      status: DownloadTaskStatus.failed,
      targetSingle: true,
      targetCollections: const [],
      requestedQuality: '320k',
      errorMessage: '网络中断',
    );
    env.downloadService.setWifiOnly(false);

    await env.downloadService.retryCollectionFailed('online:wy:801col');

    final task = env.store.listTasks().single;
    expect(task.targetSingle, isTrue);
    expect(task.targetCollections, contains('online:wy:801col'));
    expect(task.requestedQuality, 'flac');
    expect(task.status, isNot(DownloadTaskStatus.failed));

    final colRow = env.store.getCollectionTracks('online:wy:801col').single;
    expect(colRow.status, isNot(DownloadTaskStatus.failed));
  });

  testWidgets('Collections tab renders cleanly at 320x640 with large counts and failed badge',
      (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    final track = _track('901', '大体积曲目');
    env.seedTrack(
      track,
      actualQuality: 'flac24bit',
      audioSizeBytes: 1234 * 1024 * 1024,
    );
    final now = DateTime.now().millisecondsSinceEpoch;
    env.store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: 'online:wy:901col',
        kind: 'online',
        sourceListId: '901col',
        sourcePlatform: 'wy',
        name: '超长标题歌单在320像素窄屏下不应该发生任何横向溢出',
        preferredQuality: 'flac24bit',
        autoSync: false,
        totalCount: 9999,
        createdAt: now,
        updatedAt: now,
      ),
      [
        DownloadCollectionTrackRecord(
          collectionId: 'online:wy:901col',
          trackKey: buildTrackKey(track),
          position: 0,
          trackJson: jsonEncode(track.toJson()),
          status: DownloadTaskStatus.completed,
          addedAt: now,
        ),
        for (var i = 0; i < 12; i++)
          DownloadCollectionTrackRecord(
            collectionId: 'online:wy:901col',
            trackKey: 'wy:fail_$i',
            position: i + 1,
            trackJson: jsonEncode(_track('fail_$i', '失败$i').toJson()),
            status: DownloadTaskStatus.failed,
            addedAt: now,
          ),
      ],
    );
    env.downloadService.setWifiOnly(false);

    await tester.pumpWidget(
      _wrapApp(env.services, const DownloadsScreen(initialTabIndex: 1)),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.textContaining('12 首失败'), findsOneWidget);
  });
}
