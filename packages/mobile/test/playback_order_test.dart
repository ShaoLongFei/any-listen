import 'dart:io';

import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/jamesdsp_player_bridge.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:flutter_test/flutter_test.dart';

MusicTrack _track(int id) => MusicTrack(
      id: 'wy_$id',
      name: 'Song $id',
      singer: 'Artist $id',
      source: 'wy',
      musicId: '$id',
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Playback order & queue integrity regressions', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late TrackResolver resolver;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('any_listen_order_');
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

    test('Bug #1: shuffle never repeats the same track consecutively and visits every track before repeating',
        () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = List.generate(5, (i) => _track(i + 1));
      handler.seedQueueForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);

      final visitedFirstCycle = <String>[handler.snapshot.currentTrack!.id];
      String prevId = visitedFirstCycle.first;

      // Advance through 20 transitions (4 full cycles of 5 tracks)
      for (var step = 0; step < 20; step++) {
        final nextIdx = handler.computeNextIndexForTest();
        final nextId = handler.snapshot.queue[nextIdx].id;
        expect(
          nextId,
          isNot(prevId),
          reason: 'Shuffle must never pick the currently playing track again (step $step)',
        );
        if (visitedFirstCycle.length < tracks.length) {
          visitedFirstCycle.add(nextId);
        }
        handler.setCurrentIndexForTest(nextIdx);
        prevId = nextId;
      }

      // First cycle of 5 tracks must contain all 5 unique tracks without premature repeats
      expect(visitedFirstCycle.toSet().length, tracks.length);
    });

    test('Bug #1b: shuffle skipToPrevious walks back along shuffle history', () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = List.generate(6, (i) => _track(i + 1));
      handler.seedQueueForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);

      final firstIdx = handler.snapshot.currentIndex;
      final secondIdx = handler.computeNextIndexForTest();
      handler.setCurrentIndexForTest(secondIdx);
      final thirdIdx = handler.computeNextIndexForTest();
      handler.setCurrentIndexForTest(thirdIdx);

      // Going previous from 3rd must return to 2nd, then to 1st
      final backToSecond = handler.computePreviousIndexForTest();
      expect(backToSecond, secondIdx);
      handler.setCurrentIndexForTest(backToSecond);
      final backToFirst = handler.computePreviousIndexForTest();
      expect(backToFirst, firstIdx);
    });

    test('Bug #2: stale completed event from previous ExoPlayer sourceSeq is ignored', () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = [_track(1), _track(2), _track(3)];
      handler.seedQueueForTest(tracks, currentIndex: 1, loopMode: PlaybackLoopMode.listLoop);

      // Simulate active track #2 having sourceSeq=2, while a late 'completed' arrives from seq=1
      handler.setActiveJdspSourceSeqForTest(2);
      handler.handleJamesDspEventForTest(
        const JamesDspPlaybackEvent(
          playing: false,
          processingState: 'completed',
          position: Duration(seconds: 200),
          bufferedPosition: Duration(seconds: 200),
          duration: Duration(seconds: 200),
          sourceSeq: 1,
        ),
      );
      await Future<void>.delayed(const Duration(milliseconds: 30));

      // Current index must still be 1 (NOT skipped to 2 by stale seq=1 completed event)
      expect(handler.snapshot.currentIndex, 1);
    });

    test('Bug #3: addToQueueNext preserves currentTrack pointer when moving earlier or current track',
        () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = [_track(1), _track(2), _track(3), _track(4)];
      handler.seedQueueForTest(tracks, currentIndex: 2, loopMode: PlaybackLoopMode.listLoop);
      expect(handler.snapshot.currentTrack!.id, 'wy_3');

      // Moving earlier track wy_1 (index 0 < currentIndex 2) to "play next"
      handler.addToQueueNext(_track(1));
      expect(handler.snapshot.currentTrack!.id, 'wy_3');
      expect(
        handler.snapshot.queue.map((t) => t.id).toList(),
        ['wy_2', 'wy_3', 'wy_1', 'wy_4'],
      );
      expect(handler.snapshot.currentIndex, 1);

      // Calling addToQueueNext on the currently playing track wy_3 must NOT shift it after itself
      handler.addToQueueNext(_track(3));
      expect(handler.snapshot.currentTrack!.id, 'wy_3');
      expect(
        handler.snapshot.queue.map((t) => t.id).toList(),
        ['wy_2', 'wy_3', 'wy_1', 'wy_4'],
      );
      expect(handler.snapshot.currentIndex, 1);
    });

    test('Bug #4: skipToQueueItem switches currentIndex to tapped queue item', () async {
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      final tracks = [_track(1), _track(2), _track(3)];
      handler.seedQueueForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.listLoop);

      // Invoke skipToQueueItem(2) — before fix this is a BaseAudioHandler no-op!
      await handler.skipToQueueItem(2);
      expect(handler.snapshot.currentIndex, 2);
      expect(handler.snapshot.currentTrack!.id, 'wy_3');
    });
  });
}
