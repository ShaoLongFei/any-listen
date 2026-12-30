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
import 'package:any_listen_mobile/features/downloads/downloads_screen.dart';
import 'package:any_listen_mobile/features/settings/settings_screen.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

// 1x1 transparent PNG
final Uint8List _kTinyPng = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

class _CountingDownloadStore extends DownloadStore {
  _CountingDownloadStore({
    required super.db,
    required super.downloadsRootDir,
  });

  int trackCountCalls = 0;

  @override
  int totalDownloadedTrackCount() {
    trackCountCalls++;
    return super.totalDownloadedTrackCount();
  }
}

class _TrackingCatalogEngine extends CatalogEngine {
  _TrackingCatalogEngine() : super(bundleCode: '');

  int lyricCallCount = 0;

  @override
  Future<LyricData?> getMusicLyric(MusicTrack track) async {
    lyricCallCount++;
    return LyricData(
      lyric: '[00:01.00]Online lyric should never be fetched',
      lines: LyricData.parseLrc('[00:01.00]Online lyric should never be fetched'),
    );
  }
}

class _NoNetworkSourcePool extends LxSourcePool {
  _NoNetworkSourcePool() : super(loadAsset: (_) async => '');

  int getMusicUrlCalls = 0;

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
  List<String> eligibleSourcesFor(String platform, String quality) =>
      const ['fake_src'];

  @override
  Future<String> getMusicUrl({
    required String sourceId,
    required MusicTrack track,
    required String quality,
    Duration timeout = const Duration(seconds: 12),
  }) async {
    getMusicUrlCalls++;
    throw Exception('Unexpected network call for ${track.name}');
  }
}

File _seedAudioCacheEntrySync(
  String cacheDirPath,
  String cacheKey, {
  int sizeBytes = 2048,
}) {
  final dir = Directory(cacheDirPath)..createSync(recursive: true);
  final file = File('${dir.path}/$cacheKey.mp3');
  final bytes = Uint8List(sizeBytes)..setRange(0, 3, 'ID3'.codeUnits);
  file.writeAsBytesSync(bytes, flush: true);
  File('${dir.path}/index.json').writeAsStringSync(
    jsonEncode({
      cacheKey: {
        'key': cacheKey,
        'filePath': file.path,
        'contentType': 'audio/mpeg',
        'sizeBytes': sizeBytes,
        'lastAccessMs': DateTime.now().millisecondsSinceEpoch,
      },
    }),
    flush: true,
  );
  return file;
}

({
  File singleAudio,
  File singleCover,
  File playlistAudio,
  File collectionCover,
  Uint8List singleAudioBytes,
  Uint8List playlistAudioBytes,
}) _seedDownloadsAndLyrics({
  required DownloadStore store,
  required MobileDatabase db,
  required MusicTrack singleTrack,
  required MusicTrack playlistTrack,
  int singleAudioSize = 4096,
  int playlistAudioSize = 6144,
}) {
  store.audioDir.createSync(recursive: true);
  store.coversDir.createSync(recursive: true);

  final singleAudioBytes = Uint8List(singleAudioSize)
    ..setRange(0, 3, 'ID3'.codeUnits)
    ..[singleAudioSize - 1] = 0x5A;
  final singleAudio = store.audioFileFor('single_1001.mp3')
    ..writeAsBytesSync(singleAudioBytes, flush: true);
  final singleCover = store.coverFileFor('single_1001.png')
    ..writeAsBytesSync(_kTinyPng, flush: true);

  final playlistAudioBytes = Uint8List(playlistAudioSize)
    ..setRange(0, 3, 'ID3'.codeUnits)
    ..[playlistAudioSize - 1] = 0xA5;
  final playlistAudio = store.audioFileFor('playlist_2002.mp3')
    ..writeAsBytesSync(playlistAudioBytes, flush: true);
  final collectionCover = store.coverFileFor('col_cover.png')
    ..writeAsBytesSync(_kTinyPng, flush: true);

  final now = DateTime.now().millisecondsSinceEpoch;
  store.upsertDownloadedTrack(
    DownloadedTrackRecord(
      trackKey: buildTrackKey(singleTrack),
      musicId: singleTrack.musicId,
      source: singleTrack.source,
      name: singleTrack.name,
      singer: singleTrack.singer,
      albumName: singleTrack.albumName,
      interval: singleTrack.interval,
      trackJson: jsonEncode(singleTrack.toJson()),
      isSingle: true,
      requestedQuality: '320k',
      actualQuality: '320k',
      audioFileKey: 'single_1001.mp3',
      audioExt: 'mp3',
      audioSizeBytes: singleAudioBytes.length,
      coverFileKey: 'single_1001.png',
      coverUrl: 'https://example.com/single.png',
      hasLyric: true,
      singleAddedAt: now,
      downloadedAt: now,
      updatedAt: now,
    ),
  );

  store.upsertDownloadedTrack(
    DownloadedTrackRecord(
      trackKey: buildTrackKey(playlistTrack),
      musicId: playlistTrack.musicId,
      source: playlistTrack.source,
      name: playlistTrack.name,
      singer: playlistTrack.singer,
      albumName: playlistTrack.albumName,
      interval: playlistTrack.interval,
      trackJson: jsonEncode(playlistTrack.toJson()),
      isSingle: false,
      requestedQuality: 'flac',
      actualQuality: 'flac',
      audioFileKey: 'playlist_2002.mp3',
      audioExt: 'mp3',
      audioSizeBytes: playlistAudioBytes.length,
      hasLyric: true,
      downloadedAt: now,
      updatedAt: now,
    ),
  );

  store.upsertCollection(
    DownloadCollectionRecord(
      collectionId: 'online:col_1',
      kind: 'online',
      sourceListId: 'col_1',
      sourcePlatform: 'wy',
      name: 'Offline Favorites',
      coverFileKey: 'col_cover.png',
      coverUrl: 'https://example.com/col.png',
      preferredQuality: 'flac',
      autoSync: false,
      totalCount: 1,
      createdAt: now,
      updatedAt: now,
    ),
    [
      DownloadCollectionTrackRecord(
        collectionId: 'online:col_1',
        trackKey: buildTrackKey(playlistTrack),
        position: 0,
        trackJson: jsonEncode(playlistTrack.toJson()),
        status: DownloadTaskStatus.completed,
        addedAt: now,
      ),
    ],
  );

  // Backdate downloaded lyrics by 60 days (well past the 30-day TTL) to prove
  // pruneExpiredCache() always exempts type = 'downloaded'.
  final sixtyDaysAgo = now - 60 * 24 * 60 * 60 * 1000;
  db.saveDownloadedLyric(
    singleTrack.id,
    name: singleTrack.name,
    singer: singleTrack.singer,
    interval: singleTrack.interval,
    lyric: '[00:01.00]Permanent single offline lyric',
  );
  db.saveDownloadedLyric(
    playlistTrack.id,
    name: playlistTrack.name,
    singer: playlistTrack.singer,
    interval: playlistTrack.interval,
    lyric: '[00:01.00]Permanent playlist offline lyric',
  );
  db.rawDb.execute(
    "UPDATE lyric SET time = ? WHERE type = 'downloaded'",
    [sixtyDaysAgo],
  );

  // Seed expired and fresh raw lyrics, expired music_url, and expired catalog_snapshot.
  db.saveCachedLyric(
    singleTrack,
    LyricData(
      lyric: '[00:01.00]Expired raw lyric',
      lines: LyricData.parseLrc('[00:01.00]Expired raw lyric'),
    ),
  );
  db.rawDb.execute(
    "UPDATE lyric SET time = ? WHERE id = ? AND type = 'raw'",
    [sixtyDaysAgo, singleTrack.id],
  );

  db.saveCachedLyric(
    const MusicTrack(
      id: 'wy_fresh_raw',
      name: 'Fresh Track',
      singer: 'Artist',
      source: 'wy',
      musicId: 'fresh_raw',
    ),
    LyricData(
      lyric: '[00:01.00]Fresh raw lyric',
      lines: LyricData.parseLrc('[00:01.00]Fresh raw lyric'),
    ),
  );

  db.saveCachedMusicUrl('expired_url_key', 'https://example.com/a.mp3', 'src');
  db.rawDb.execute(
    'UPDATE music_url SET time = ? WHERE id = ?',
    [now - 60 * 60 * 1000, 'expired_url_key'],
  );

  db.saveCatalogSnapshot('expired_snap_key', '{"ok":true}');
  db.rawDb.execute(
    'UPDATE catalog_snapshot SET updated_at = ? WHERE snap_key = ?',
    [now - 48 * 60 * 60 * 1000, 'expired_snap_key'],
  );

  return (
    singleAudio: singleAudio,
    singleCover: singleCover,
    playlistAudio: playlistAudio,
    collectionCover: collectionCover,
    singleAudioBytes: singleAudioBytes,
    playlistAudioBytes: playlistAudioBytes,
  );
}

void main() {
  const singleTrack = MusicTrack(
    id: 'wy_1001',
    name: 'Offline Single',
    singer: 'Single Artist',
    source: 'wy',
    musicId: '1001',
    interval: '03:20',
    albumName: 'Single Album',
  );
  const playlistTrack = MusicTrack(
    id: 'wy_2002',
    name: 'Playlist Only Offline',
    singer: 'Playlist Artist',
    source: 'wy',
    musicId: '2002',
    interval: '04:05',
    albumName: 'Playlist Album',
  );

  test(
    'Review Focus #5: clearing audio cache and expired DB caches never deletes downloaded files or lyrics',
    () async {
      final tmpDir = Directory.systemTemp.createTempSync('dl_cache_iso_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory('${tmpDir.path}/downloads'),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: '${tmpDir.path}/audio_cache',
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      probe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });

      final catalog = _TrackingCatalogEngine();
      final sourcePool = _NoNetworkSourcePool();
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
        downloadStore: store,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      // 1. Seed AudioCacheProxy + DownloadStore audio/cover + downloaded & raw lyrics + expired DB caches.
      final cacheKey = AudioCacheProxy.cacheKey('wy_cached_999', '128k');
      final bytes = Uint8List(2048)..setRange(0, 3, 'ID3'.codeUnits);
      await cacheProxy.startCachingStream(
        cacheKey,
        ValidatedAudioStream(
          sourceId: 'mock_cache',
          url: 'https://example.com/$cacheKey.mp3',
          fileType: 'mp3',
          contentType: 'audio/mpeg',
          contentLength: bytes.length,
          prefixChunks: [bytes],
          remainingStream: const Stream<Uint8List>.empty(),
          cancelToken: CancelToken(),
          latencyMs: 5,
        ),
      );
      await cacheProxy.waitForDownload(cacheKey);
      final cachedFile = cacheProxy.getCompleteFile(cacheKey)!;
      expect(cacheProxy.totalCacheBytes(), 2048);

      final seeded = _seedDownloadsAndLyrics(
        store: store,
        db: db,
        singleTrack: singleTrack,
        playlistTrack: playlistTrack,
      );
      final initialDownloadBytes = store.totalDownloadBytes();
      expect(
        initialDownloadBytes,
        seeded.singleAudioBytes.length +
            seeded.playlistAudioBytes.length +
            _kTinyPng.length * 2,
      );

      // 2. Trigger cacheProxy.clearAllCache() and db.pruneExpiredCache().
      cacheProxy.clearAllCache();
      db.pruneExpiredCache();

      // 3. Assert AudioCacheProxy is 0 bytes and expired caches are pruned.
      expect(cacheProxy.totalCacheBytes(), 0);
      expect(cacheProxy.cachedTrackCount, 0);
      expect(cacheProxy.getCompleteFile(cacheKey), isNull);
      expect(cachedFile.existsSync(), isFalse);

      expect(
        db.rawDb.select(
          "SELECT 1 FROM lyric WHERE id = ? AND type = 'raw'",
          [singleTrack.id],
        ),
        isEmpty,
      );
      expect(
        db.rawDb.select(
          "SELECT 1 FROM lyric WHERE id = 'wy_fresh_raw' AND type = 'raw'",
        ),
        hasLength(1),
      );
      expect(
        db.rawDb.select(
          'SELECT 1 FROM music_url WHERE id = ?',
          ['expired_url_key'],
        ),
        isEmpty,
      );
      expect(
        db.rawDb.select(
          'SELECT 1 FROM catalog_snapshot WHERE snap_key = ?',
          ['expired_snap_key'],
        ),
        isEmpty,
      );

      // 4. Assert DownloadStore audio, covers, and offline lyrics remain 100% intact & playable.
      expect(store.totalDownloadBytes(), initialDownloadBytes);
      expect(seeded.singleAudio.existsSync(), isTrue);
      expect(seeded.singleAudio.readAsBytesSync(), seeded.singleAudioBytes);
      expect(seeded.singleCover.existsSync(), isTrue);
      expect(seeded.singleCover.readAsBytesSync(), _kTinyPng);
      expect(seeded.playlistAudio.existsSync(), isTrue);
      expect(seeded.playlistAudio.readAsBytesSync(), seeded.playlistAudioBytes);
      expect(seeded.collectionCover.existsSync(), isTrue);
      expect(seeded.collectionCover.readAsBytesSync(), _kTinyPng);

      expect(
        db.getDownloadedLyric(singleTrack.id)?.lines.single.text,
        'Permanent single offline lyric',
      );
      expect(
        db.getDownloadedLyric(playlistTrack.id)?.lines.single.text,
        'Permanent playlist offline lyric',
      );

      final playback = await resolver.resolveForPlayback(singleTrack);
      expect(playback.localFile?.path, seeded.singleAudio.path);
      expect(playback.sourceName, 'download');
      final lyric = await resolver.resolveLyric(singleTrack);
      expect(lyric?.lines.single.text, 'Permanent single offline lyric');
      expect(sourcePool.getMusicUrlCalls, 0);
      expect(catalog.lyricCallCount, 0);
    },
  );

  testWidgets(
    'SettingsScreen shows independent offline storage metrics, confirms clear-cache exemption, and toggles Wi-Fi-only',
    (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('settings_dl_ui_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory('${tmpDir.path}/downloads'),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: '${tmpDir.path}/audio_cache',
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      final catalog = _TrackingCatalogEngine();
      final sourcePool = _NoNetworkSourcePool();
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
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      // Seed 2 KB LRU audio cache + cover cache + 2 unique downloaded tracks (1 single + 1 playlist-only = ~1.5 MB).
      final cacheKey = AudioCacheProxy.cacheKey('wy_cached_lru', '128k');
      final cachedAudioFile = _seedAudioCacheEntrySync(
        '${tmpDir.path}/audio_cache',
        cacheKey,
        sizeBytes: 2048,
      );
      final coverCacheDir = Directory('${tmpDir.path}/libCachedImageData')
        ..createSync(recursive: true);
      final cachedCoverFile = File('${coverCacheDir.path}/cached_cover.bin')
        ..writeAsBytesSync(Uint8List(1024), flush: true);
      final seeded = _seedDownloadsAndLyrics(
        store: store,
        db: db,
        singleTrack: singleTrack,
        playlistTrack: playlistTrack,
        singleAudioSize: 1024 * 1024,
        playlistAudioSize: 512 * 1024,
      );
      final expectedDownloadBytes = store.totalDownloadBytes();
      final expectedDownloadMb =
          '${(expectedDownloadBytes / (1024 * 1024)).toStringAsFixed(1)} MB';

      final downloadService = DownloadService(
        store: store,
        db: db,
        cacheProxy: cacheProxy,
        networkProbe: probe,
        resolveAudioStream: (_, _, _) async => null,
      );
      await downloadService.init();
      addTearDown(downloadService.dispose);

      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
        roamEngine: RoamEngine(
          db: db,
          graphClient: WyGraphClient(catalog: catalog),
        ),
        downloadStore: store,
        downloadService: downloadService,
        networkProbe: probe,
        tempDirPath: tmpDir.path,
      );

      expect(services.downloadService.wifiOnlyEnabled, isFalse);
      expect(db.getSetting(DownloadService.wifiOnlySettingKey), 'false');

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: const SettingsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 10 GiB LRU audio cache card reports ONLY the 2.0 KB LRU cache, NOT the ~1.5 MB offline downloads.
      await tester.scrollUntilVisible(find.text('音频缓存 (1 首)'), 260);
      expect(find.text('音频缓存 (1 首)'), findsOneWidget);
      expect(find.text('2.0 KB'), findsOneWidget);

      // Independent offline download row counts BOTH single + playlist-only unique tracks (2 首).
      final dlRow = find.byKey(const Key('settings_download_storage_row'));
      await tester.scrollUntilVisible(dlRow, 260);
      expect(dlRow, findsOneWidget);
      expect(find.text('离线下载：2 首 · $expectedDownloadMb'), findsOneWidget);
      expect(find.text('永久保留，不受清空缓存影响'), findsOneWidget);

      // Clear-cache confirmation dialog explicitly states exemption; Cancel leaves cache intact.
      await tester.ensureVisible(find.text('清空缓存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('清空缓存'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('不会删除「我的下载」中的离线歌曲、封面与离线歌词'),
        findsOneWidget,
      );

      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(cacheProxy.totalCacheBytes(), 2048);

      // Confirm clear cache: clears LRU cache & expired DB entries while keeping offline downloads intact.
      await tester.tap(find.text('清空缓存'));
      await tester.pumpAndSettle();
      final dialogConfirm = find.descendant(
        of: find.byType(FilledButton),
        matching: find.text('清空缓存'),
      );
      await tester.tap(dialogConfirm);
      await tester.pump();
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();

      expect(cacheProxy.totalCacheBytes(), 0);
      expect(cachedAudioFile.existsSync(), isFalse);
      expect(
        db.rawDb.select(
          "SELECT 1 FROM lyric WHERE id = ? AND type = 'raw'",
          [singleTrack.id],
        ),
        isEmpty,
      );
      expect(
        db.rawDb.select(
          'SELECT 1 FROM music_url WHERE id = ?',
          ['expired_url_key'],
        ),
        isEmpty,
      );
      expect(cachedCoverFile.existsSync(), isFalse);
      expect(store.totalDownloadBytes(), expectedDownloadBytes);
      expect(seeded.singleAudio.existsSync(), isTrue);
      expect(seeded.singleCover.existsSync(), isTrue);
      expect(seeded.playlistAudio.existsSync(), isTrue);
      expect(seeded.collectionCover.existsSync(), isTrue);
      expect(
        db.getDownloadedLyric(singleTrack.id)?.lines.single.text,
        'Permanent single offline lyric',
      );
      expect(
        db.getDownloadedLyric(playlistTrack.id)?.lines.single.text,
        'Permanent playlist offline lyric',
      );
      expect(find.text('音频缓存 (0 首)'), findsOneWidget);
      expect(find.text('离线下载：2 首 · $expectedDownloadMb'), findsOneWidget);

      // Toggle "仅在 Wi-Fi 下下载" ON -> persists in MobileDatabase and updates DownloadService.
      final wifiSwitch = find.byKey(const Key('settings_wifi_only_switch'));
      await tester.scrollUntilVisible(wifiSwitch, 260);
      await tester.ensureVisible(wifiSwitch);
      await tester.pumpAndSettle();
      expect(find.text('仅在 Wi-Fi 下下载'), findsOneWidget);
      expect(tester.widget<SwitchListTile>(wifiSwitch).value, isFalse);

      await tester.tap(wifiSwitch);
      await tester.pumpAndSettle();
      expect(services.downloadService.wifiOnlyEnabled, isTrue);
      expect(db.getSetting(DownloadService.wifiOnlySettingKey), 'true');
      expect(tester.widget<SwitchListTile>(wifiSwitch).value, isTrue);

      await tester.tap(wifiSwitch);
      await tester.pumpAndSettle();
      expect(services.downloadService.wifiOnlyEnabled, isFalse);
      expect(db.getSetting(DownloadService.wifiOnlySettingKey), 'false');
      expect(tester.widget<SwitchListTile>(wifiSwitch).value, isFalse);

      // Tapping independent offline storage row opens DownloadsScreen.
      await tester.ensureVisible(dlRow);
      await tester.pumpAndSettle();
      await tester.tap(dlRow);
      await tester.pumpAndSettle();
      expect(find.byType(DownloadsScreen), findsOneWidget);
    },
  );

  testWidgets(
    'SettingsScreen skips _refreshBreakdown on progress-only download ticks and refreshes on inventory change',
    (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('settings_dl_tick_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = _CountingDownloadStore(
        db: db,
        downloadsRootDir: Directory('${tmpDir.path}/downloads'),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: '${tmpDir.path}/audio_cache',
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      final catalog = _TrackingCatalogEngine();
      final sourcePool = _NoNetworkSourcePool();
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
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      _seedDownloadsAndLyrics(
        store: store,
        db: db,
        singleTrack: singleTrack,
        playlistTrack: playlistTrack,
      );
      expect(store.totalDownloadedTrackCount(), 2);
      store.trackCountCalls = 0;

      final downloadService = DownloadService(
        store: store,
        db: db,
        cacheProxy: cacheProxy,
        networkProbe: probe,
        resolveAudioStream: (_, _, _) async => null,
      );
      await downloadService.init();
      addTearDown(downloadService.dispose);

      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
        roamEngine: RoamEngine(
          db: db,
          graphClient: WyGraphClient(catalog: catalog),
        ),
        downloadStore: store,
        downloadService: downloadService,
        networkProbe: probe,
        tempDirPath: tmpDir.path,
      );

      final controller = StreamController<DownloadOverviewSnapshot>.broadcast();
      addTearDown(controller.close);
      final baseOverview = store.getOverview();
      final now = DateTime.now().millisecondsSinceEpoch;

      DownloadOverviewSnapshot withProgress(
        int progressBytes, {
        int? totalBytes,
        int? completedOverride,
      }) {
        return DownloadOverviewSnapshot(
          singles: baseOverview.singles,
          collections: baseOverview.collections
              .map(
                (c) => DownloadCollectionRecord(
                  collectionId: c.collectionId,
                  kind: c.kind,
                  sourceListId: c.sourceListId,
                  sourcePlatform: c.sourcePlatform,
                  name: c.name,
                  coverFileKey: c.coverFileKey,
                  coverUrl: c.coverUrl,
                  preferredQuality: c.preferredQuality,
                  autoSync: c.autoSync,
                  totalCount: c.totalCount,
                  createdAt: c.createdAt,
                  updatedAt: c.updatedAt,
                  completedCount: completedOverride ?? c.completedCount,
                  failedCount: c.failedCount,
                  totalSizeBytes: c.totalSizeBytes,
                ),
              )
              .toList(),
          tasks: [
            DownloadTaskRecord(
              taskId: 't1',
              trackKey: 'wy:9999',
              musicId: '9999',
              source: 'wy',
              name: 'Downloading Track',
              singer: 'Artist',
              trackJson: '{}',
              requestedQuality: '320k',
              targetSingle: true,
              targetCollections: const [],
              status: DownloadTaskStatus.downloading,
              progressBytes: progressBytes,
              totalBytes: 10000,
              createdAt: now,
              updatedAt: now,
            ),
          ],
          totalBytes: totalBytes ?? baseOverview.totalBytes,
        );
      }

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            mobileServicesProvider.overrideWithValue(services),
            downloadOverviewProvider.overrideWith((ref) async* {
              yield withProgress(0);
              yield* controller.stream;
            }),
          ],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: const SettingsScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final callsAfterMount = store.trackCountCalls;
      expect(callsAfterMount, greaterThanOrEqualTo(1));

      // Progress-only ticks must NOT trigger _refreshBreakdown() disk I/O.
      for (final bytes in [1000, 2500, 5000, 7500, 9999]) {
        controller.add(withProgress(bytes));
        await tester.pump();
      }
      expect(store.trackCountCalls, callsAfterMount);

      // Byte total change triggers exactly one refresh.
      controller.add(withProgress(10000, totalBytes: baseOverview.totalBytes + 4096));
      await tester.pumpAndSettle();
      expect(store.trackCountCalls, callsAfterMount + 1);

      // Collection completedCount change triggers exactly one more refresh.
      controller.add(
        withProgress(
          10000,
          totalBytes: baseOverview.totalBytes + 4096,
          completedOverride: 2,
        ),
      );
      await tester.pumpAndSettle();
      expect(store.trackCountCalls, callsAfterMount + 2);
    },
  );
}
