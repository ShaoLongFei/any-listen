import 'dart:io';

import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:audio_service/audio_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('AnyListenAudioHandler background foreground-service keep-alive', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late TrackResolver resolver;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('any_listen_keepalive_');
      db = MobileDatabase.open(':memory:');
      final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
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

    tearDown(() {
      db.close();
      if (tmpDir.existsSync()) tmpDir.deleteSync(recursive: true);
    });

    test('default pauseKeepAliveDuration is 30 minutes', () {
      expect(AnyListenAudioHandler.defaultPauseKeepAliveDuration, const Duration(minutes: 30));
    });

    test('pause keeps foreground service alive until pauseKeepAliveDuration elapses, then stops cleanly while preserving queue', () async {
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(milliseconds: 80),
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      // Seed queue & simulate active playback state
      const track = MusicTrack(
        id: 'wy_100',
        name: '晴天',
        singer: '周杰伦',
        source: 'wy',
        musicId: '100',
      );
      handler.addToQueueNext(track);
      handler.playbackState.add(
        handler.playbackState.value.copyWith(
          playing: true,
          processingState: AudioProcessingState.ready,
        ),
      );

      // Schedule pause timeout directly via pause()
      try {
        await handler.pause();
      } catch (_) {
        // Fallback just_audio player has no platform channel in pure VM tests;
        // pause keep-alive timer should still be armed.
      }

      // Immediately after pause: service must NOT have transitioned to idle yet
      expect(handler.hasActivePauseKeepAliveTimer, isTrue);
      expect(handler.playbackState.value.processingState, isNot(AudioProcessingState.idle));

      // Wait past the 80ms pause keep-alive timeout
      await Future<void>.delayed(const Duration(milliseconds: 140));

      expect(handler.hasActivePauseKeepAliveTimer, isFalse);
      expect(handler.playbackState.value.processingState, AudioProcessingState.idle);
      expect(handler.playbackState.value.playing, isFalse);
      // Queue & current track remain intact for later resume
      expect(handler.snapshot.queue.length, 1);
      expect(handler.snapshot.currentIndex, 0);
    });

    test('cancelling pause keep-alive timer on resume prevents premature stop', () async {
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(milliseconds: 90),
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.playbackState.add(
        handler.playbackState.value.copyWith(
          playing: true,
          processingState: AudioProcessingState.ready,
        ),
      );
      handler.armPauseKeepAliveTimerForTest();
      expect(handler.hasActivePauseKeepAliveTimer, isTrue);

      await Future<void>.delayed(const Duration(milliseconds: 30));
      handler.cancelPauseKeepAliveTimerForTest();
      expect(handler.hasActivePauseKeepAliveTimer, isFalse);

      await Future<void>.delayed(const Duration(milliseconds: 100));
      // Still ready — not stopped!
      expect(handler.playbackState.value.processingState, AudioProcessingState.ready);
    });

    test('transient idle state during active track switch maps to loading to prevent FGS teardown', () {
      expect(
        AnyListenAudioHandler.mapProcessingStateForService('idle', isSwitchingTrack: true),
        AudioProcessingState.loading,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService('idle', isSwitchingTrack: false),
        AudioProcessingState.idle,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService('buffering', isSwitchingTrack: true),
        AudioProcessingState.buffering,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService('ready', isSwitchingTrack: false),
        AudioProcessingState.ready,
      );
    });
  });
}
