import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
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
import 'package:any_listen_mobile/features/widgets/cover_art_image.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

// 1x1 transparent PNG
final Uint8List _kTinyPng = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

class _TrackingCatalogEngine extends CatalogEngine {
  _TrackingCatalogEngine() : super(bundleCode: '');

  int lyricCallCount = 0;

  @override
  Future<LyricData?> getMusicLyric(MusicTrack track) async {
    lyricCallCount++;
    return LyricData(
      lyric: '[00:01.00]Online lyric should not be fetched',
      lines: LyricData.parseLrc('[00:01.00]Online lyric should not be fetched'),
    );
  }
}

class _ControlledSourcePool extends LxSourcePool {
  _ControlledSourcePool({
    this.onWaitUntilPlayable,
    this.urlBuilder,
  }) : super(loadAsset: (_) async => '');

  final Future<void> Function()? onWaitUntilPlayable;
  final Future<String> Function(MusicTrack track, String quality)? urlBuilder;
  int waitCalls = 0;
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
  }) async {
    waitCalls++;
    if (onWaitUntilPlayable != null) {
      await onWaitUntilPlayable!();
    }
  }

  @override
  List<String> eligibleSourcesFor(String platform, String quality) =>
      const ['fake_src'];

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
    getMusicUrlCalls++;
    if (urlBuilder != null) {
      return urlBuilder!(track, quality);
    }
    throw Exception('Unexpected network call for ${track.name}');
  }
}

DownloadedTrackRecord _seedDownloadedTrack({
  required DownloadStore store,
  required MobileDatabase db,
  required MusicTrack track,
  String actualQuality = '320k',
  String fileKey = 'track_x_320k.mp3',
  int byteSize = 4096,
  String? lyric,
}) {
  store.audioDir.createSync(recursive: true);
  final audioFile = store.audioFileFor(fileKey);
  final bytes = Uint8List(byteSize);
  if (bytes.length >= 3) {
    bytes.setRange(0, 3, 'ID3'.codeUnits);
  }
  audioFile.writeAsBytesSync(bytes, flush: true);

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
    isSingle: true,
    requestedQuality: actualQuality,
    actualQuality: actualQuality,
    audioFileKey: fileKey,
    audioExt: 'mp3',
    audioSizeBytes: bytes.length,
    hasLyric: lyric != null,
    singleAddedAt: now,
    downloadedAt: now,
    updatedAt: now,
  );
  store.upsertDownloadedTrack(record);

  if (lyric != null) {
    db.saveDownloadedLyric(
      track.id,
      name: track.name,
      singer: track.singer,
      interval: track.interval,
      lyric: lyric,
    );
  }
  return record;
}

void main() {
  const trackX = MusicTrack(
    id: 'wy_1001',
    name: 'Offline Song',
    singer: 'Offline Artist',
    source: 'wy',
    musicId: '1001',
    interval: '03:30',
    albumName: 'Offline Album',
  );

  test(
    'Review Focus #4: offline playback resolves downloaded audio file and lyric with zero network calls',
    () async {
      final tmpDir = Directory.systemTemp.createTempSync('dl_offline_play_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory('${tmpDir.path}/downloads'),
      );
      final cacheProxy = AudioCacheProxy(cacheDirPath: '${tmpDir.path}/cache');
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      probe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });

      final catalog = _TrackingCatalogEngine();
      final sourcePool = _ControlledSourcePool();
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

      // Seed both a regular cached lyric and a downloaded offline lyric.
      db.saveCachedLyric(
        trackX,
        LyricData(
          lyric: '[00:01.00]Raw cached lyric',
          lines: LyricData.parseLrc('[00:01.00]Raw cached lyric'),
        ),
      );
      final record = _seedDownloadedTrack(
        store: store,
        db: db,
        track: trackX,
        lyric: '[00:01.00]Offline downloaded lyric',
      );
      final expectedPath = store.audioFileFor(record.audioFileKey).path;

      // 1. Offline audio resolves straight from DownloadStore
      final resolved = await resolver.resolveForPlayback(trackX);
      expect(resolved.localFile?.path, expectedPath);
      expect(resolved.uri, Uri.file(expectedPath));
      expect(resolved.sourceName, 'download');
      expect(resolved.fromCache, isTrue);
      expect(resolved.quality, '320k');
      expect(resolver.isForegroundResolving, isFalse);
      expect(sourcePool.waitCalls, 0);
      expect(sourcePool.getMusicUrlCalls, 0);

      // 2. Offline lyric resolves from db.getDownloadedLyric before cached/network lyric
      final lyric = await resolver.resolveLyric(trackX);
      expect(lyric?.lines.single.text, 'Offline downloaded lyric');
      expect(catalog.lyricCallCount, 0);

      // 3. Delete physical audio file -> must gracefully fall through instead of throwing FileSystemException
      File(expectedPath).deleteSync();
      await expectLater(
        resolver.resolveForPlayback(trackX),
        throwsA(isA<SocketException>()),
      );
      expect(resolver.isForegroundResolving, isFalse);
    },
  );

  test(
    'downloaded track takes priority over AudioCacheProxy and skips prefetchTrack & online calls',
    () async {
      final tmpDir = Directory.systemTemp.createTempSync('dl_priority_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory('${tmpDir.path}/downloads'),
      );
      final cacheDir = Directory('${tmpDir.path}/cache')..createSync(recursive: true);
      final cacheProxy = AudioCacheProxy(cacheDirPath: cacheDir.path);
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });

      final sourcePool = _ControlledSourcePool();
      final resolver = TrackResolver(
        db: db,
        catalog: _TrackingCatalogEngine(),
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
        downloadStore: store,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      // Seed AudioCacheProxy complete file for trackX as well.
      final cacheKey = AudioCacheProxy.cacheKey(trackX.id, '128k');
      final cacheBytes = Uint8List(2048)..setRange(0, 3, 'ID3'.codeUnits);
      await cacheProxy.startCachingStream(
        cacheKey,
        ValidatedAudioStream(
          sourceId: 'mock_cache',
          url: 'https://example.com/${trackX.id}.mp3',
          fileType: 'mp3',
          contentType: 'audio/mpeg',
          contentLength: cacheBytes.length,
          prefixChunks: [cacheBytes],
          remainingStream: const Stream<Uint8List>.empty(),
          cancelToken: CancelToken(),
          latencyMs: 5,
        ),
      );
      await cacheProxy.waitForDownload(cacheKey);
      final cachedFile = cacheProxy.getCompleteFile(cacheKey);
      expect(cachedFile, isNotNull);

      final record = _seedDownloadedTrack(
        store: store,
        db: db,
        track: trackX,
        actualQuality: 'flac',
        fileKey: 'track_x_flac.flac',
      );
      final downloadedPath = store.audioFileFor(record.audioFileKey).path;

      // hasInstantCache and resolveForPlayback prioritize DownloadStore
      expect(resolver.hasInstantCache(trackX, desiredQuality: '128k'), isTrue);
      final hit = await resolver.resolveForPlayback(trackX, desiredQuality: '128k');
      expect(hit.sourceName, 'download');
      expect(hit.localFile?.path, downloadedPath);
      expect(hit.quality, 'flac');

      // prefetchTrack skips already-downloaded track completely
      await resolver.prefetchTrack(trackX);
      expect(sourcePool.waitCalls, 0);
      expect(sourcePool.getMusicUrlCalls, 0);

      // If downloaded file becomes 0-byte empty, gracefully fall through to AudioCacheProxy
      File(downloadedPath).writeAsBytesSync(const []);
      final fallbackHit = await resolver.resolveForPlayback(trackX, desiredQuality: '128k');
      expect(fallbackHit.fromCache, isTrue);
      expect(fallbackHit.sourceName, '本地缓存');
      expect(fallbackHit.localFile?.path, cachedFile!.path);
    },
  );

  test('isForegroundResolving tracks active online resolve and resets on completion/error', () async {
    final tmpDir = Directory.systemTemp.createTempSync('dl_fg_flag_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    final cacheProxy = AudioCacheProxy(cacheDirPath: '${tmpDir.path}/cache');
    addTearDown(cacheProxy.dispose);
    final probe = NetworkProbeService(useNativeChannel: false);
    addTearDown(probe.dispose);
    probe.applyNativeStatus({
      'transport': 'wifi',
      'isMetered': false,
      'hasInternet': true,
    });

    final gateStarted = Completer<void>();
    final gateRelease = Completer<void>();
    final sourcePool = _ControlledSourcePool(
      onWaitUntilPlayable: () async {
        if (!gateStarted.isCompleted) gateStarted.complete();
        await gateRelease.future;
      },
      urlBuilder: (_, _) async => throw Exception('boom'),
    );

    final resolver = TrackResolver(
      db: db,
      catalog: _TrackingCatalogEngine(),
      sourcePool: sourcePool,
      scorer: SourceScorer(db: db),
      racer: SourceRacer(),
      cacheProxy: cacheProxy,
      networkProbe: probe,
    );
    addTearDown(resolver.dispose);

    expect(resolver.isForegroundResolving, isFalse);

    final future = resolver.resolveForPlayback(trackX);
    await gateStarted.future;
    expect(resolver.isForegroundResolving, isTrue);

    gateRelease.complete();
    await expectLater(future, throwsA(isA<Exception>()));
    expect(resolver.isForegroundResolving, isFalse);
  });

  testWidgets('CoverArtImage renders localFilePath via Image.file without network', (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('dl_cover_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final coverFile = File('${tmpDir.path}/cover.png')..writeAsBytesSync(_kTinyPng);

    await tester.pumpWidget(
      MaterialApp(
        theme: JournalTheme.light(),
        home: Scaffold(
          body: CoverArtImage(
            url: 'https://invalid.example.invalid/unreachable.jpg',
            localFilePath: coverFile.path,
            width: 64,
            height: 64,
          ),
        ),
      ),
    );
    await tester.pump();

    final imageFinder = find.byType(Image);
    expect(imageFinder, findsOneWidget);
    final imageWidget = tester.widget<Image>(imageFinder);
    expect(imageWidget.image, isA<FileImage>());
    expect((imageWidget.image as FileImage).file.path, coverFile.path);

    // Missing localFilePath falls back cleanly instead of rendering FileImage
    await tester.pumpWidget(
      MaterialApp(
        theme: JournalTheme.light(),
        home: const Scaffold(
          body: CoverArtImage(
            url: null,
            localFilePath: '/nonexistent/path/missing_cover.png',
            width: 64,
            height: 64,
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(Image), findsNothing);
    expect(find.byIcon(Icons.album_outlined), findsOneWidget);
  });

  test('MobileAppServices defaults downloadStore/downloadService and downloadOverviewProvider emits snapshot', () async {
    final tmpDir = Directory.systemTemp.createTempSync('dl_provider_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    final cacheProxy = AudioCacheProxy(cacheDirPath: '${tmpDir.path}/cache');
    addTearDown(cacheProxy.dispose);
    final catalog = _TrackingCatalogEngine();
    final sourcePool = _ControlledSourcePool();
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
    );
    addTearDown(services.downloadService.dispose);

    expect(services.downloadStore, isNotNull);
    expect(services.downloadService, isNotNull);

    final container = ProviderContainer(
      overrides: [mobileServicesProvider.overrideWithValue(services)],
    );
    addTearDown(container.dispose);

    final sub = container.listen(downloadOverviewProvider, (_, _) {});
    addTearDown(sub.close);
    final snap = await container.read(downloadOverviewProvider.future);
    expect(snap.singles, isEmpty);
    expect(snap.collections, isEmpty);
    expect(snap.tasks, isEmpty);
  });

  test(
    'resolveAudioStreamForDownload releases track-wide cooldown on total failure and skips foreground flag & AudioCacheProxy',
    () async {
      final tmpDir = Directory.systemTemp.createTempSync('dl_cooldown_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final cacheProxy = AudioCacheProxy(cacheDirPath: '${tmpDir.path}/cache');
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      probe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });

      final scorer = SourceScorer(db: db);
      for (final tier in const ['flac', '320k', '128k']) {
        for (var i = 0; i < 3; i++) {
          scorer.recordAttempt(
            sourceId: 'fake_src',
            platform: trackX.source,
            quality: tier,
            outcome: 'success',
            latencyMs: 120,
          );
        }
      }
      // One prior miss on 320k means a second unreleased miss would trigger cooldown.
      scorer.recordAttempt(
        sourceId: 'fake_src',
        platform: trackX.source,
        quality: '320k',
        outcome: 'failure',
        latencyMs: 120,
      );
      expect(scorer.getStats('fake_src', trackX.source, '320k')!.cooldownUntil, 0);

      final attemptedQualities = <String>[];
      late final TrackResolver resolver;
      final sourcePool = _ControlledSourcePool(
        onWaitUntilPlayable: () async {
          expect(resolver.isForegroundResolving, isFalse);
        },
        urlBuilder: (_, quality) async {
          expect(resolver.isForegroundResolving, isFalse);
          attemptedQualities.add(quality);
          throw Exception('copyright blocked');
        },
      );
      resolver = TrackResolver(
        db: db,
        catalog: _TrackingCatalogEngine(),
        sourcePool: sourcePool,
        scorer: scorer,
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      await expectLater(
        resolver.resolveAudioStreamForDownload(trackX, 'flac'),
        throwsA(isA<Exception>()),
      );

      expect(attemptedQualities, const ['flac', '320k', '128k']);
      expect(resolver.isForegroundResolving, isFalse);
      for (final tier in const ['flac', '320k', '128k']) {
        expect(
          cacheProxy.getCompleteFile(AudioCacheProxy.cacheKey(trackX.id, tier)),
          isNull,
        );
        expect(
          scorer.getStats('fake_src', trackX.source, tier)!.cooldownUntil,
          0,
        );
      }
      expect(scorer.getStats('fake_src', trackX.source, 'flac')!.consecutiveFailures, 0);
      expect(scorer.getStats('fake_src', trackX.source, '320k')!.consecutiveFailures, 1);
      expect(scorer.getStats('fake_src', trackX.source, '128k')!.consecutiveFailures, 0);
    },
  );
}
