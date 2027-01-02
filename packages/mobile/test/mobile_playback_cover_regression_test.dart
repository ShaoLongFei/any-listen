import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:audio_session/audio_session.dart';
import 'package:dio/dio.dart';
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/audio_session_coordinator.dart';
import 'package:koda_mobile/core/player/jamesdsp_player_bridge.dart';
import 'package:koda_mobile/core/player/play_url_cache.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/widgets/cover_art_image.dart';
import 'package:koda_mobile/theme/skin_registry.dart';
import 'package:koda_mobile/theme/skin_theme_builder.dart';
import 'package:path/path.dart' as p;

MusicTrack _makeTrack(int i, {String source = 'wy', String? picUrl}) =>
    MusicTrack(
      id: '${source}_$i',
      name: 'Track $i',
      singer: 'Artist $i',
      source: source,
      musicId: '$i',
      picUrl: picUrl,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Commit 1 regressions — Playback, AudioCacheProxy, PlayUrlCache, Covers', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late AudioCacheProxy cacheProxy;
    late TrackResolver resolver;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('koda_commit1_reg_');
      db = MobileDatabase.open(':memory:');
      cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      final catalog = CatalogEngine(
        bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};',
      );
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
      );
    });

    tearDown(() async {
      resolver.dispose();
      db.close();
      if (tmpDir.existsSync()) {
        tmpDir.deleteSync(recursive: true);
      }
    });

    test('transient audio interruption preserves pending resume across internal pause and auto-resumes on end',
        () async {
      var playing = true;
      var pauseCalls = 0;
      var playCalls = 0;

      late AudioSessionCoordinator coord;
      coord = AudioSessionCoordinator(
        isPlaying: () => playing,
        onPause: () {
          pauseCalls++;
          playing = false;
        },
        onPlay: () {
          playCalls++;
          playing = true;
        },
        onSetVolume: (_) {},
      );
      addTearDown(coord.dispose);

      coord.handleInterruptionEventForTest(
        AudioInterruptionEvent(true, AudioInterruptionType.pause),
      );
      expect(pauseCalls, 1);
      expect(coord.hasPendingInterruptionResumeForTest, isTrue);

      coord.handleInterruptionEventForTest(
        AudioInterruptionEvent(false, AudioInterruptionType.pause),
      );
      expect(playCalls, 1);
      expect(playing, isTrue);
      expect(coord.hasPendingInterruptionResumeForTest, isFalse);

      // Headphone unplug (becoming noisy) must NOT set pending resume.
      coord.handleBecomingNoisyForTest();
      expect(pauseCalls, 2);
      expect(coord.hasPendingInterruptionResumeForTest, isFalse);

      // Manual pause on AnyListenAudioHandler clears pending resume, whereas
      // interruption pause wired into AudioSessionCoordinator does NOT clear it.
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      handler.sessionCoordinatorForTest.handleInterruptionEventForTest(
        AudioInterruptionEvent(true, AudioInterruptionType.pause),
      );
      // Even if engine isn't actively playing in unit test, calling explicit pause clears flag.
      await handler.pause();
      expect(
        handler.sessionCoordinatorForTest.hasPendingInterruptionResumeForTest,
        isFalse,
      );
    });

    test('OS MediaSession 50-item sliding window maps queueIndex and skipToQueueItem relative to window start',
        () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = List.generate(80, (i) => _makeTrack(i + 1));
      handler.seedQueueForTest(tracks, currentIndex: 40);

      // Window should center around index 40: start = 15, len = 50 (indices 15..64)
      expect(handler.osQueueWindowStartForTest, 15);
      expect(handler.osQueueWindowLengthForTest, 50);
      expect(handler.queue.value.length, 50);
      expect(handler.queue.value.first.id, tracks[15].id);

      // Emitting engine event at full index 40 must publish relative queueIndex 25 (40 - 15)
      handler.handleJamesDspEventForTest(
        const JamesDspPlaybackEvent(
          playing: true,
          processingState: 'ready',
          position: Duration(seconds: 5),
          bufferedPosition: Duration(seconds: 30),
          duration: Duration(seconds: 180),
        ),
      );
      expect(handler.playbackState.value.queueIndex, 25);

      // OS MediaSession skipToQueueItem(0) must resolve to full index 15 (start + 0)
      await handler.skipToQueueItem(0);
      expect(handler.snapshot.currentIndex, 15);

      // In-app playQueueIndex(70) must resolve directly to full index 70
      await handler.playQueueIndex(70);
      expect(handler.snapshot.currentIndex, 70);
      expect(handler.osQueueWindowStartForTest, 30);
    });

    test('clearQueue and removing last item clear OS queue, mediaItem, and isPlaying',
        () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.seedQueueForTest([_makeTrack(1), _makeTrack(2)], currentIndex: 0);
      handler.handleJamesDspEventForTest(
        const JamesDspPlaybackEvent(
          playing: true,
          processingState: 'ready',
          position: Duration(seconds: 12),
          bufferedPosition: Duration(seconds: 30),
          duration: Duration(seconds: 180),
        ),
      );
      expect(handler.snapshot.isPlaying, isTrue);
      expect(handler.queue.value, hasLength(2));

      handler.clearQueue();
      expect(handler.snapshot.queue, isEmpty);
      expect(handler.snapshot.currentIndex, -1);
      expect(handler.snapshot.isPlaying, isFalse);
      expect(handler.queue.value, isEmpty);
      expect(handler.mediaItem.value, isNull);

      // Re-seed single item and remove it via removeFromQueue
      handler.seedQueueForTest([_makeTrack(9)], currentIndex: 0);
      expect(handler.queue.value, hasLength(1));
      handler.removeFromQueue(0);
      expect(handler.snapshot.queue, isEmpty);
      expect(handler.snapshot.currentIndex, -1);
      expect(handler.snapshot.isPlaying, isFalse);
      expect(handler.snapshot.position, Duration.zero);
      expect(handler.snapshot.duration, Duration.zero);
      expect(handler.queue.value, isEmpty);
      expect(handler.mediaItem.value, isNull);
    });

    test('PlayUrlCache SQLite fallback preserves original expiry and does not double TTL',
        () {
      var clockMs = 1_000_000;
      const ttlMs = 10 * 60 * 1000; // 10 minutes
      final cache = PlayUrlCache(
        db: db,
        urlCacheTtlMs: ttlMs,
        nowMs: () => clockMs,
      );

      cache.saveCachedUrl('wy:101', '320k', 'https://cdn.example/song.mp3', 'srcA');
      cache.clearMemory();

      // Advance 9m 30s — still valid in SQLite (30s left)
      clockMs += 9 * 60 * 1000 + 30 * 1000;
      final hit = cache.getCachedUrl('wy:101', '320k');
      expect(hit, isNotNull);
      expect(hit!.url, 'https://cdn.example/song.mp3');

      // Advance 31s (total 10m 01s since original save) — MUST now be expired in memory too!
      clockMs += 31 * 1000;
      expect(cache.getCachedUrl('wy:101', '320k'), isNull);
    });

    test('AudioCacheProxy serves complete bytes when active download finishes & renames mid-stream',
        () async {
      await cacheProxy.ensureRunning();
      final totalBytes = 128 * 1024;
      final prefix = Uint8List.fromList([
        0x49, 0x44, 0x33, 0x03, // ID3 magic
        ...List<int>.filled(32 * 1024 - 4, 0xAA),
      ]);
      final restController = StreamController<Uint8List>();
      final key = AudioCacheProxy.cacheKey('wy:stream_race', '128k');
      final validated = ValidatedAudioStream(
        sourceId: 'src@128k',
        url: 'https://cdn.example/race.mp3',
        fileType: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: totalBytes,
        prefixChunks: [prefix],
        remainingStream: restController.stream,
        cancelToken: CancelToken(),
        latencyMs: 10,
      );

      final uri = await cacheProxy.startCachingStream(key, validated);

      // Start HTTP client reading the active download
      final client = HttpClient();
      addTearDown(() => client.close(force: true));
      final req = await client.getUrl(uri);
      final resp = await req.close();
      expect(resp.statusCode, HttpStatus.ok);
      expect(resp.contentLength, totalBytes);

      final received = BytesBuilder(copy: false);
      final readDone = resp.listen(received.add).asFuture<void>();

      // Drip remaining chunks and complete download while client is actively reading
      await Future<void>.delayed(const Duration(milliseconds: 20));
      restController.add(Uint8List.fromList(List<int>.filled(48 * 1024, 0xBB)));
      await Future<void>.delayed(const Duration(milliseconds: 20));
      restController.add(Uint8List.fromList(List<int>.filled(48 * 1024, 0xCC)));
      await restController.close();

      await readDone.timeout(const Duration(seconds: 5));
      await cacheProxy.waitForDownload(key);

      final bytes = received.takeBytes();
      expect(bytes.length, totalBytes);
      expect(bytes.sublist(0, 4), [0x49, 0x44, 0x33, 0x03]);
      expect(bytes.last, 0xCC);
    });

    test('MobileDatabase.upsertTrack does not clobber hydrated valid cover_url with broken placeholder',
        () {
      final trackBroken = _makeTrack(
        77,
        source: 'tx',
        picUrl: 'http://y.gtimg.cn/music/photo_new/T002R300x300M000.jpg',
      );
      db.upsertTrack(trackBroken);
      expect(db.getTrack(trackBroken.trackKey)?.picUrl, isNull);

      const validCover = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000validMid.jpg';
      db.updateTrackCover(trackBroken.trackKey, validCover);
      expect(db.getTrack(trackBroken.trackKey)?.picUrl, validCover);

      // Re-upserting track with broken placeholder must NOT overwrite valid cover
      db.upsertTrack(trackBroken);
      expect(db.getTrack(trackBroken.trackKey)?.picUrl, validCover);

      // updateTrackCover also rejects known-invalid placeholders
      db.updateTrackCover(trackBroken.trackKey, 'https://example.com/no_pic.jpg');
      expect(db.getTrack(trackBroken.trackKey)?.picUrl, validCover);
    });

    test('resolveMediaArtUriForTrack filters broken HTTP placeholders', () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final broken = _makeTrack(
        88,
        source: 'kg',
        picUrl: 'http://imge.kugou.com/stdmusic/400/',
      );
      expect(handler.resolveMediaArtUriForTrack(broken), isNull);

      final valid = _makeTrack(
        89,
        source: 'wy',
        picUrl: 'http://p1.music.126.net/abc/123.jpg',
      );
      final uri = handler.resolveMediaArtUriForTrack(valid);
      expect(uri, isNotNull);
      expect(uri!.scheme, 'https');
    });

    testWidgets('CoverArtImage local file branch uses bounded cacheWidth/cacheHeight',
        (tester) async {
      // Minimal valid 1x1 PNG
      final pngBytes = Uint8List.fromList(<int>[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
        0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
        0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
        0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
      ]);
      final coverFile = File(p.join(tmpDir.path, 'cover.png'))
        ..writeAsBytesSync(pngBytes);

      final skin = SkinRegistry.resolve(null);
      await tester.pumpWidget(
        MaterialApp(
          theme: SkinThemeBuilder.buildTheme(skin),
          home: Scaffold(
            body: CoverArtImage(
              url: null,
              localFilePath: coverFile.path,
              width: 48,
              height: 48,
            ),
          ),
        ),
      );

      final img = tester.widget<Image>(find.byType(Image));
      expect(img.image, isA<ResizeImage>());
      final resized = img.image as ResizeImage;
      expect(resized.width, isNotNull);
      expect(resized.height, isNotNull);
    });
  });
}
