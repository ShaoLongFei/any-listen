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
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/downloads/download_quality_sheet.dart';
import 'package:any_listen_mobile/features/library/library_screen.dart';
import 'package:any_listen_mobile/features/player_sheet/play_detail_sheet.dart';
import 'package:any_listen_mobile/features/widgets/add_to_playlist_sheet.dart';
import 'package:any_listen_mobile/features/widgets/collection_detail_page.dart';
import 'package:any_listen_mobile/features/widgets/cover_art_image.dart';
import 'package:any_listen_mobile/features/widgets/track_tile.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

final Uint8List _kTinyPng = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

class _TestEnv {
  _TestEnv({
    required this.tmpDir,
    required this.db,
    required this.store,
    required this.networkProbe,
    required this.downloadService,
    required this.services,
  });

  final Directory tmpDir;
  final MobileDatabase db;
  final DownloadStore store;
  final NetworkProbeService networkProbe;
  final DownloadService downloadService;
  final MobileAppServices services;

  static Future<_TestEnv> create({
    DownloadAudioResolver? resolveAudioStream,
  }) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_dl_sheet_');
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
    final handler = AnyListenAudioHandler(db: db, resolver: resolver);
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

  DownloadedTrackRecord seedTrack(
    MusicTrack track, {
    required String actualQuality,
    String? audioFileKey,
    bool isSingle = false,
    bool withCover = false,
  }) {
    store.audioDir.createSync(recursive: true);
    final key = audioFileKey ?? '${track.source}_${track.musicId}_$actualQuality.mp3';
    final file = store.audioFileFor(key);
    file.writeAsBytesSync(Uint8List(2048), flush: true);

    String? coverFileKey;
    if (withCover) {
      store.coversDir.createSync(recursive: true);
      coverFileKey = '${track.source}_${track.musicId}.png';
      store.coverFileFor(coverFileKey).writeAsBytesSync(_kTinyPng, flush: true);
    }

    final now = DateTime.now().millisecondsSinceEpoch;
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
      audioExt: 'mp3',
      audioSizeBytes: 2048,
      coverFileKey: coverFileKey,
      coverUrl: track.picUrl,
      singleAddedAt: isSingle ? now : null,
      downloadedAt: now,
      updatedAt: now,
    );
    store.upsertDownloadedTrack(record);
    return record;
  }
}

class _SheetLauncher extends ConsumerWidget {
  const _SheetLauncher({required this.onOpen});

  final void Function(BuildContext context, WidgetRef ref) onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: Center(
        child: FilledButton(
          onPressed: () => onOpen(context, ref),
          child: const Text('OPEN_SHEET'),
        ),
      ),
    );
  }
}

MusicTrack _track(String id, String name, {String singer = '歌手', String source = 'wy'}) {
  return MusicTrack(
    id: '${source}_$id',
    name: name,
    singer: singer,
    source: source,
    musicId: id,
    picUrl: 'https://p2.music.126.net/test/$id.jpg',
  );
}

Widget _wrapApp(MobileAppServices services, Widget home) {
  return ProviderScope(
    overrides: [mobileServicesProvider.overrideWithValue(services)],
    child: MaterialApp(
      theme: JournalTheme.light(),
      home: home,
    ),
  );
}

void main() {
  testWidgets('Single track sheet pre-selects preferred_quality, lists 4 tiers + fallback note, and enqueues chosen quality',
      (tester) async {
    final completer = Completer<ResolvedDownloadAudio?>();
    final env = await _TestEnv.create(
      resolveAudioStream: (_, _, _) => completer.future,
    );
    addTearDown(() async {
      if (!completer.isCompleted) completer.complete(null);
      await env.dispose();
    });

    env.db.setSetting('preferred_quality', '320k');
    final track = _track('101', '晴天', singer: '周杰伦');

    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, ref) => DownloadQualitySheet.showForTrack(ctx, ref, track),
        ),
      ),
    );

    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('128k（标准音质）'), findsOneWidget);
    expect(find.text('320k（高品音质）'), findsOneWidget);
    expect(find.text('FLAC（无损音质）'), findsOneWidget);
    expect(find.text('FLAC 24bit（Hi-Res 母带）'), findsOneWidget);
    expect(find.text('若目标音质全音源不可用，将自动下载最高可用音质'), findsOneWidget);

    final radioGroup = tester.widget<RadioGroup<String>>(
      find.byType(RadioGroup<String>),
    );
    expect(radioGroup.groupValue, '320k');

    await tester.tap(find.text('FLAC（无损音质）'));
    await tester.pump();
    await tester.tap(find.text('开始下载'));
    await tester.pumpAndSettle();

    final tasks = env.store.listTasks();
    expect(tasks, hasLength(1));
    expect(tasks.first.trackKey, buildTrackKey(track));
    expect(tasks.first.requestedQuality, 'flac');
    expect(tasks.first.targetSingle, isTrue);
  });

  testWidgets('wifiOnly cellular notice offers wait-for-Wi-Fi and one-time cellular override',
      (tester) async {
    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    env.downloadService.setWifiOnly(true);
    env.networkProbe.applyNativeStatus({
      'transport': 'cellular',
      'isMetered': true,
      'isConnected': true,
    });

    final trackA = _track('201', '稻香');
    final trackB = _track('202', '花海');
    var nextTrack = trackA;

    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, ref) => DownloadQualitySheet.showForTrack(ctx, ref, nextTrack),
        ),
      ),
    );

    // Choice 1: wait for Wi-Fi
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('当前为移动网络，已开启「仅 Wi-Fi 下载」'), findsOneWidget);
    expect(find.text('等待 Wi-Fi 后自动开始'), findsOneWidget);
    expect(find.text('仅本次用流量下载'), findsOneWidget);

    await tester.tap(find.text('等待 Wi-Fi 后自动开始'));
    await tester.pumpAndSettle();

    expect(find.text('已加入队列，等待连接 Wi-Fi 后自动下载'), findsOneWidget);
    final taskA = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(trackA));
    expect(taskA.status, DownloadTaskStatus.waitingWifi);
    expect(taskA.allowCellular, isFalse);

    // Choice 2: allow cellular once
    nextTrack = trackB;
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('仅本次用流量下载'));
    await tester.pumpAndSettle();

    final taskB = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(trackB));
    expect(taskB.allowCellular, isTrue);
  });

  testWidgets('wifiOnly metered Wi-Fi shows override prompt, skips prompt when already satisfied, and offline shows waiting SnackBar',
      (tester) async {
    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    env.downloadService.setWifiOnly(true);
    env.networkProbe.applyNativeStatus({
      'transport': 'wifi',
      'isMetered': true,
      'isConnected': true,
    });

    final trackWait = _track('211', '热点等待');
    final trackOverride = _track('212', '热点放行');
    final trackSatisfied = _track('213', '已有无损');
    final trackOffline = _track('214', '离线等待');
    env.seedTrack(trackSatisfied, actualQuality: 'flac', isSingle: false);

    var nextTrack = trackWait;
    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, ref) => DownloadQualitySheet.showForTrack(ctx, ref, nextTrack),
        ),
      ),
    );

    // 1. Metered Wi-Fi -> wait for Wi-Fi
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('当前为按流量计费网络（热点），已开启「仅 Wi-Fi 下载」'), findsOneWidget);
    expect(find.text('等待 Wi-Fi 后自动开始'), findsOneWidget);
    expect(find.text('仅本次用流量下载'), findsOneWidget);

    await tester.tap(find.text('等待 Wi-Fi 后自动开始'));
    await tester.pumpAndSettle();

    expect(find.text('已加入队列，等待连接 Wi-Fi 后自动下载'), findsOneWidget);
    final waitTask = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(trackWait));
    expect(waitTask.status, DownloadTaskStatus.waitingWifi);
    expect(waitTask.allowCellular, isFalse);

    // 2. Metered Wi-Fi -> one-time override
    nextTrack = trackOverride;
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('仅本次用流量下载'));
    await tester.pumpAndSettle();

    final overrideTask = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(trackOverride));
    expect(overrideTask.allowCellular, isTrue);

    // 3. Already satisfied track -> skips metered prompt (zero network needed)
    env.db.setSetting('preferred_quality', '128k');
    nextTrack = trackSatisfied;
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('当前为按流量计费网络（热点），已开启「仅 Wi-Fi 下载」'), findsNothing);
    expect(find.text('加入单曲离线列表（免重复下载）'), findsOneWidget);
    await tester.tap(find.text('加入单曲离线列表（免重复下载）'));
    await tester.pumpAndSettle();
    expect(find.text('已加入单曲离线列表（免重复下载）'), findsOneWidget);

    // 4. Offline -> hides cellular override button, shows waiting SnackBar copy
    env.networkProbe.applyNativeStatus({
      'transport': 'offline',
      'isMetered': false,
      'isConnected': false,
    });
    nextTrack = trackOffline;
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('仅本次用流量下载'), findsNothing);
    expect(find.text('当前处于离线状态，已开启「仅 Wi-Fi 下载」，将在连接 Wi-Fi 后自动下载'), findsOneWidget);

    await tester.tap(find.text('开始下载'));
    await tester.pumpAndSettle();

    expect(find.text('已加入队列，等待连接 Wi-Fi 后自动下载'), findsOneWidget);
    final offlineTask = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(trackOffline));
    expect(offlineTask.status, DownloadTaskStatus.waitingWifi);
    expect(offlineTask.allowCellular, isFalse);
  });

  testWidgets('Synced user playlist shows reusable & upgrade counts, upgrades quality, and supports disable sync',
      (tester) async {
    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    final t1 = _track('301', 'Track One');
    final t2 = _track('302', 'Track Two');
    final t3 = _track('303', 'Track Three');
    env.seedTrack(t1, actualQuality: '128k');
    env.seedTrack(t2, actualQuality: '320k');

    const meta = DownloadCollectionMeta(
      collectionId: 'user:p1',
      kind: 'user',
      sourceListId: 'p1',
      name: '通勤歌单',
    );
    await env.downloadService.enqueueCollection(
      meta,
      [t1, t2, t3],
      '128k',
      autoSync: true,
    );

    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, ref) => DownloadQualitySheet.showForCollection(
            ctx,
            ref,
            collectionMeta: meta,
            tracks: [t1, t2, t3],
            isUserPlaylist: true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();

    expect(find.text('关闭离线同步并释放无引用文件'), findsOneWidget);

    // Selecting 320k: t2 reusable (1), t1 upgrade (1), t3 new download (1)
    await tester.tap(find.text('320k（高品音质）'));
    await tester.pump();
    expect(find.text('共 3 首 · 可直接复用 1 首 · 需下载 1 首'), findsOneWidget);
    expect(find.text('将升级已有 1 首低音质曲目'), findsOneWidget);

    // Selecting FLAC: both t1 & t2 upgrade (2)
    await tester.tap(find.text('FLAC（无损音质）'));
    await tester.pump();
    expect(find.text('将升级已有 2 首低音质曲目'), findsOneWidget);

    await tester.tap(find.text('确认升级并同步'));
    await tester.pumpAndSettle();

    expect(env.store.getCollection('user:p1')!.preferredQuality, 'flac');
    final t1Task = env.store.listTasks().firstWhere((t) => t.trackKey == buildTrackKey(t1));
    expect(t1Task.requestedQuality, 'flac');
    expect(env.store.getDownloadedTrack(buildTrackKey(t1)), isNotNull);

    // Re-open and disable sync
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('关闭离线同步并释放无引用文件'));
    await tester.tap(find.text('关闭离线同步并释放无引用文件'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('确定关闭'));
    await tester.pumpAndSettle();

    expect(env.store.getCollection('user:p1'), isNull);
    expect(env.store.getDownloadedTrack(buildTrackKey(t1)), isNull);
  });

  testWidgets('default and last_played playlists are excluded from sheet and Library detail AppBar',
      (tester) async {
    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    final track = _track('401', '夜曲');
    env.db.addTrackToPlaylist('love', track);
    env.db.addTrackToPlaylist('last_played', track);
    env.db.addTrackToPlaylist('default', track);

    // Direct static guard check
    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, ref) => DownloadQualitySheet.showForCollection(
            ctx,
            ref,
            collectionMeta: const DownloadCollectionMeta(
              collectionId: 'user:default',
              kind: 'user',
              sourceListId: 'default',
              name: '默认试听',
            ),
            tracks: [track],
            isUserPlaylist: true,
          ),
        ),
      ),
    );
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();
    expect(find.text('128k（标准音质）'), findsNothing);

    // Library navigation check
    await tester.pumpWidget(_wrapApp(env.services, const LibraryScreen()));
    await tester.pumpAndSettle();

    // love -> offline download button visible
    await tester.tap(find.text('我喜欢的音乐'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('离线下载'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();

    // last_played -> hidden
    await tester.tap(find.text('最近播放'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('离线下载'), findsNothing);
    expect(find.byTooltip('管理离线同步'), findsNothing);
    await tester.pageBack();
    await tester.pumpAndSettle();

    // default -> hidden
    await tester.tap(find.text('默认试听'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('离线下载'), findsNothing);
    expect(find.byTooltip('管理离线同步'), findsNothing);
  });

  testWidgets('TrackTile, AddToPlaylistSheet, CollectionDetailPage, Library mutations, and PlayDetailSheet wire offline covers and auto-sync hooks',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final env = await _TestEnv.create();
    addTearDown(env.dispose);

    final track = _track('501', '枫', singer: '周杰伦');
    final rec = env.seedTrack(
      track,
      actualQuality: 'flac',
      isSingle: true,
      withCover: true,
    );
    final customPl = env.db.createPlaylist('我的精选');
    await env.downloadService.enqueueCollection(
      const DownloadCollectionMeta(
        collectionId: 'user:love',
        kind: 'user',
        sourceListId: 'love',
        name: '我喜欢的音乐',
      ),
      const [],
      'flac',
      autoSync: true,
    );
    await env.downloadService.enqueueCollection(
      DownloadCollectionMeta(
        collectionId: 'user:${customPl.id}',
        kind: 'user',
        sourceListId: customPl.id,
        name: customPl.name,
      ),
      const [],
      '320k',
      autoSync: true,
    );

    // 1. TrackTile shows offline checkmark, passes localFilePath, shows downloaded menu label, and syncs love toggle
    await tester.pumpWidget(
      _wrapApp(
        env.services,
        Scaffold(
          body: TrackTile(
            track: track,
            onTap: () {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byIcon(Icons.download_done_rounded), findsOneWidget);
    final coverWidget = tester.widget<CoverArtImage>(find.byType(CoverArtImage));
    expect(
      coverWidget.localFilePath,
      env.store.coverFileFor(rec.coverFileKey!).path,
    );

    // Menu shows downloaded quality badge
    await tester.tap(find.byIcon(Icons.more_vert_rounded));
    await tester.pumpAndSettle();
    expect(find.text('已下载 · FLAC / 切换音质'), findsOneWidget);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();

    // Toggle love on -> auto-syncs into user:love
    await tester.tap(find.byIcon(Icons.favorite_border_rounded));
    await tester.pumpAndSettle();
    expect(
      env.store.getCollectionTracks('user:love').map((e) => e.trackKey),
      contains(buildTrackKey(track)),
    );

    // Toggle love off -> removes from user:love
    await tester.tap(find.byIcon(Icons.favorite_rounded));
    await tester.pumpAndSettle();
    expect(
      env.store.getCollectionTracks('user:love').map((e) => e.trackKey),
      isNot(contains(buildTrackKey(track))),
    );

    // 2. AddToPlaylistSheet (opened as modal bottom sheet) hooks onUserPlaylistTracksAdded
    await tester.pumpWidget(
      _wrapApp(
        env.services,
        _SheetLauncher(
          onOpen: (ctx, _) => AddToPlaylistSheet.open(ctx, track),
        ),
      ),
    );
    await tester.tap(find.text('OPEN_SHEET'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('我的精选'));
    await tester.pumpAndSettle();
    expect(
      env.store.getCollectionTracks('user:${customPl.id}').map((e) => e.trackKey),
      contains(buildTrackKey(track)),
    );

    // 3. CollectionDetailPage toggles label from 下载全部 to 已离线 · 同步新增
    await tester.pumpWidget(
      _wrapApp(
        env.services,
        CollectionDetailPage(
          title: '热歌榜',
          collectionKind: 'chart',
          sourcePlatform: 'wy',
          sourceListId: '3778678',
          initialTracks: [track],
          loader: () async => [track],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('下载全部'), findsOneWidget);

    await env.downloadService.enqueueCollection(
      const DownloadCollectionMeta(
        collectionId: 'chart:wy:3778678',
        kind: 'chart',
        sourceListId: '3778678',
        sourcePlatform: 'wy',
        name: '热歌榜',
      ),
      [track],
      '320k',
    );
    await tester.pumpAndSettle();
    expect(find.text('已离线 · 同步新增'), findsOneWidget);

    // 4. LibraryScreen rename & delete hooks + _PlaylistDetailPage remove track hook
    await tester.pumpWidget(_wrapApp(env.services, const LibraryScreen()));
    await tester.pumpAndSettle();

    // Open custom playlist detail and remove track -> auto-sync removes it from collection
    await tester.tap(find.text('我的精选'));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.remove_circle_outline));
    await tester.pumpAndSettle();
    expect(
      env.store.getCollectionTracks('user:${customPl.id}'),
      isEmpty,
    );
    await tester.pageBack();
    await tester.pumpAndSettle();

    // Rename custom playlist -> updates synced collection name
    await tester.tap(find.byType(PopupMenuButton<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('重命名'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '夜间歌单');
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();
    expect(env.store.getCollection('user:${customPl.id}')!.name, '夜间歌单');

    // Delete custom playlist -> deletes synced collection
    await tester.tap(find.byType(PopupMenuButton<String>).first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('删除歌单'));
    await tester.pumpAndSettle();
    expect(env.store.getCollection('user:${customPl.id}'), isNull);

    // 5. PlayDetailSheet shows downloaded indicator icon, offline cover, and syncs love toggle
    await tester.pumpWidget(
      ProviderScope(
        key: const ValueKey('play_detail_scope'),
        overrides: [
          mobileServicesProvider.overrideWithValue(env.services),
          playerSnapshotProvider.overrideWith(
            (ref) => Stream.value(
              PlayerSnapshot(
                queue: [track],
                currentIndex: 0,
                duration: const Duration(minutes: 4),
              ),
            ),
          ),
        ],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const PlayDetailSheet(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byTooltip('已下载 · 切换音质'), findsOneWidget);
    final detailCover = tester.widget<CoverArtImage>(find.byType(CoverArtImage));
    expect(
      detailCover.localFilePath,
      env.store.coverFileFor(rec.coverFileKey!).path,
    );

    await tester.tap(find.byTooltip('喜欢'));
    await tester.pump();
    expect(
      env.store.getCollectionTracks('user:love').map((e) => e.trackKey),
      contains(buildTrackKey(track)),
    );
    await tester.tap(find.byTooltip('取消喜欢'));
    await tester.pump();
    expect(
      env.store.getCollectionTracks('user:love').map((e) => e.trackKey),
      isNot(contains(buildTrackKey(track))),
    );

    // Dispose player widget cleanly
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  }, timeout: const Timeout(Duration(seconds: 20)));
}
