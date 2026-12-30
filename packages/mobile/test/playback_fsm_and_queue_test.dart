import 'dart:math';

import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/jamesdsp_player_bridge.dart';
import 'package:any_listen_mobile/core/player/pause_keep_alive_controller.dart';
import 'package:any_listen_mobile/core/player/playback_engine_adapter.dart';
import 'package:any_listen_mobile/core/player/playback_fsm.dart';
import 'package:any_listen_mobile/core/player/playback_queue_controller.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:audio_service/audio_service.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:just_audio/just_audio.dart';

MusicTrack _track(int id) => MusicTrack(
      id: 'wy_$id',
      name: 'Song $id',
      singer: 'Artist $id',
      source: 'wy',
      musicId: '$id',
    );

void main() {
  group('MobilePlaybackFsm', () {
    test('switch generation fencing and autoSkipping keep isSwitchingTrack accurate', () {
      final fsm = MobilePlaybackFsm();
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
      expect(fsm.state.isSwitchingTrack, isFalse);

      final gen1 = fsm.beginTrackSwitch();
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.isSwitchingTrack, isTrue);

      final seq1 = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen1, sourceSeq: seq1);
      expect(fsm.state.phase, MobilePlaybackPhase.loading);
      expect(fsm.state.activeSourceSeq, seq1);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // Transient idle while switching must not clear switching state.
      fsm.onEngineState(processingState: 'idle', playing: false, sourceSeq: seq1);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // finishTrackSwitch with scheduledAutoSkip keeps autoSkipping active.
      fsm.finishTrackSwitch(gen1, scheduledAutoSkip: true);
      expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // Starting a newer switch invalidates stale gen1.
      final gen2 = fsm.beginTrackSwitch();
      expect(gen2, isNot(gen1));
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // Stale gen1 must NOT clear isSwitchingTrack or change phase.
      fsm.finishTrackSwitch(gen1, scheduledAutoSkip: false);
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // Stale markLoadingSource with gen1 must be ignored.
      fsm.markLoadingSource(generation: gen1, sourceSeq: 99);
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.activeSourceSeq, seq1);

      // Matching gen2 clears switching state.
      fsm.finishTrackSwitch(gen2, scheduledAutoSkip: false);
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
      expect(fsm.state.isSwitchingTrack, isFalse);
    });

    test('finishTrackSwitch does not clobber readyPlaying state reached before finally runs', () {
      final fsm = MobilePlaybackFsm();
      final gen = fsm.beginTrackSwitch();
      final seq = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen, sourceSeq: seq);
      fsm.onEngineState(processingState: 'ready', playing: true, sourceSeq: seq);

      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      fsm.finishTrackSwitch(gen, scheduledAutoSkip: false);
      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      expect(fsm.state.isSwitchingTrack, isFalse);
    });

    test('sourceSeq fencing rejects stale events and markCompletedIfUnseen fires once per seq', () {
      final fsm = MobilePlaybackFsm();
      fsm.setActiveSourceSeq(2);

      expect(fsm.acceptEngineEvent(sourceSeq: 1), isFalse);
      expect(fsm.acceptEngineEvent(sourceSeq: 2), isTrue);
      expect(fsm.acceptEngineEvent(sourceSeq: 0), isTrue);

      // Stale completed seq is rejected.
      expect(fsm.markCompletedIfUnseen(1), isFalse);

      // Active seq completes once, duplicate is suppressed.
      expect(fsm.markCompletedIfUnseen(2), isTrue);
      expect(fsm.state.phase, MobilePlaybackPhase.completed);
      expect(fsm.markCompletedIfUnseen(2), isFalse);

      // Replaying the same track (e.g. singleLoop) emits ready and re-arms completion.
      fsm.onEngineState(processingState: 'ready', playing: true, sourceSeq: 2);
      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      expect(fsm.markCompletedIfUnseen(2), isTrue);
    });

    test('recordLoadErrorAndShouldAutoSkip allows errors 1..4, stops on 5, and resets on ready', () {
      final fsm = MobilePlaybackFsm();
      expect(MobilePlaybackFsm.maxConsecutiveLoadErrors, 4);

      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 1
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 2
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 3
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 4
      expect(fsm.state.consecutiveLoadErrors, 4);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isFalse); // 5
      expect(fsm.state.consecutiveLoadErrors, 5);

      fsm.setActiveSourceSeq(2);
      fsm.onEngineState(processingState: 'ready', playing: true, sourceSeq: 2);
      expect(fsm.state.consecutiveLoadErrors, 0);
      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 1 again
    });

    test('markAutoSkipping and markStopped update phase accurately', () {
      final fsm = MobilePlaybackFsm();
      fsm.markAutoSkipping();
      expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);
      expect(fsm.state.isSwitchingTrack, isTrue);

      fsm.markStopped();
      expect(fsm.state.phase, MobilePlaybackPhase.stopped);
      expect(fsm.state.isSwitchingTrack, isFalse);
    });

    test('mapProcessingStateForService protects idle during active track switches', () {
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('idle', isSwitchingTrack: true),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('idle', isSwitchingTrack: false),
        AudioProcessingState.idle,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('loading', isSwitchingTrack: false),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('buffering', isSwitchingTrack: false),
        AudioProcessingState.buffering,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('ready', isSwitchingTrack: false),
        AudioProcessingState.ready,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('completed', isSwitchingTrack: false),
        AudioProcessingState.completed,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('unknown', isSwitchingTrack: true),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService('unknown', isSwitchingTrack: false),
        AudioProcessingState.idle,
      );
    });
  });

  group('PlaybackQueueController', () {
    late MobileDatabase db;
    late PlaybackQueueController queue;

    setUp(() {
      db = MobileDatabase.open(':memory:');
      queue = PlaybackQueueController(db: db, rng: Random(42));
    });

    tearDown(() {
      db.close();
    });

    test('playTracks, appendTracks, replaceUpcoming, and SQLite restore round-trip', () {
      final tracks = [_track(1), _track(2), _track(3)];
      final startedIdx = queue.playTracks(
        tracks,
        startIndex: 0,
        queueContextId: 'roam:seed_1',
        skipKnownUnplayable: true,
        isUnplayable: (id) => id == 'wy_1',
      );
      expect(startedIdx, 1);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy_2');
      expect(queue.queueContextId, 'roam:seed_1');

      // Mismatched context is ignored.
      expect(
        queue.appendTracks([_track(4)], expectedContextId: 'other'),
        isFalse,
      );
      // Matching context appends and deduplicates.
      expect(
        queue.appendTracks([_track(2), _track(4), _track(5)], expectedContextId: 'roam:seed_1'),
        isTrue,
      );
      expect(queue.queue.map((t) => t.id).toList(), ['wy_1', 'wy_2', 'wy_3', 'wy_4', 'wy_5']);

      // replaceUpcoming keeps 0..currentIndex and deduplicates against prefix.
      expect(
        queue.replaceUpcoming([_track(1), _track(6), _track(7)], expectedContextId: 'other'),
        isFalse,
      );
      expect(
        queue.replaceUpcoming([_track(1), _track(6), _track(7)], expectedContextId: 'roam:seed_1'),
        isTrue,
      );
      expect(queue.queue.map((t) => t.id).toList(), ['wy_1', 'wy_2', 'wy_6', 'wy_7']);
      expect(queue.currentIndex, 1);

      // Cycle loop mode to singleLoop and persist.
      expect(queue.cycleLoopMode(), PlaybackLoopMode.singleLoop);
      expect(db.getSetting('loop_mode'), 'singleLoop');
      expect(queue.setCurrentIndex(2), isTrue);
      expect(queue.setCurrentIndex(99), isFalse);
      expect(db.getSetting('queue_current_index'), '2');

      // Restore into a fresh controller instance using the same SQLite DB.
      final restored = PlaybackQueueController(db: db);
      restored.restoreFromDb();
      expect(restored.queue.map((t) => t.id).toList(), ['wy_1', 'wy_2', 'wy_6', 'wy_7']);
      expect(restored.currentIndex, 2);
      expect(restored.currentTrack?.id, 'wy_6');
      expect(restored.loopMode, PlaybackLoopMode.singleLoop);
    });

    test('addToQueueNext handles before current, after current, and same as current', () {
      queue.seedForTest([_track(1), _track(2), _track(3), _track(4)], currentIndex: 2);
      expect(queue.currentTrack?.id, 'wy_3');

      // Before current (wy_1 at index 0 -> placed right after wy_3).
      queue.addToQueueNext(_track(1));
      expect(queue.queue.map((t) => t.id).toList(), ['wy_2', 'wy_3', 'wy_1', 'wy_4']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy_3');

      // After current (wy_4 at index 3 -> placed right after wy_3).
      queue.addToQueueNext(_track(4));
      expect(queue.queue.map((t) => t.id).toList(), ['wy_2', 'wy_3', 'wy_4', 'wy_1']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy_3');

      // Same as current (wy_3) is a no-op.
      queue.addToQueueNext(_track(3));
      expect(queue.queue.map((t) => t.id).toList(), ['wy_2', 'wy_3', 'wy_4', 'wy_1']);
      expect(queue.currentIndex, 1);
    });

    test('removeAt handles before, after, at current, out-of-bounds, and emptying', () {
      queue.seedForTest([_track(1), _track(2), _track(3), _track(4)], currentIndex: 2);

      // Out of bounds.
      expect(queue.removeAt(-1).changed, isFalse);
      expect(queue.removeAt(99).changed, isFalse);

      // Before current -> decrements currentIndex without reload.
      final rBefore = queue.removeAt(0);
      expect(rBefore.changed, isTrue);
      expect(rBefore.shouldReloadCurrent, isFalse);
      expect(rBefore.becameEmpty, isFalse);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy_3');

      // After current -> keeps currentIndex unchanged without reload.
      final rAfter = queue.removeAt(2);
      expect(rAfter.shouldReloadCurrent, isFalse);
      expect(queue.currentIndex, 1);
      expect(queue.queue.map((t) => t.id).toList(), ['wy_2', 'wy_3']);

      // At current (last element) -> clamps index and requests reload.
      final rAt = queue.removeAt(1);
      expect(rAt.shouldReloadCurrent, isTrue);
      expect(rAt.becameEmpty, isFalse);
      expect(queue.currentIndex, 0);
      expect(queue.currentTrack?.id, 'wy_2');

      // Removing final remaining item empties queue.
      final rLast = queue.removeAt(0);
      expect(rLast.becameEmpty, isTrue);
      expect(rLast.shouldReloadCurrent, isFalse);
      expect(queue.currentIndex, -1);
      expect(queue.queue, isEmpty);
      expect(db.getPlayQueue(), isEmpty);
    });

    test('reorder moves up, down, and preserves current track pointer', () {
      queue.seedForTest([_track(1), _track(2), _track(3), _track(4)], currentIndex: 1);
      expect(queue.currentTrack?.id, 'wy_2');

      // Move current track (index 1) down past index 3 (newIndex=4 per ReorderableListView).
      queue.reorder(1, 4);
      expect(queue.queue.map((t) => t.id).toList(), ['wy_1', 'wy_3', 'wy_4', 'wy_2']);
      expect(queue.currentIndex, 3);
      expect(queue.currentTrack?.id, 'wy_2');

      // Move wy_4 (index 2) up to index 0.
      queue.reorder(2, 0);
      expect(queue.queue.map((t) => t.id).toList(), ['wy_4', 'wy_1', 'wy_3', 'wy_2']);
      expect(queue.currentIndex, 3);

      // Move wy_2 (index 3) up to index 1.
      queue.reorder(3, 1);
      expect(queue.queue.map((t) => t.id).toList(), ['wy_4', 'wy_2', 'wy_1', 'wy_3']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy_2');
    });

    test('clear and cycleLoopMode persist changes cleanly', () {
      queue.playTracks([_track(1), _track(2)], queueContextId: 'ctx_1');
      expect(queue.cycleLoopMode(), PlaybackLoopMode.singleLoop);
      expect(queue.cycleLoopMode(), PlaybackLoopMode.shuffle);
      expect(queue.cycleLoopMode(), PlaybackLoopMode.listLoop);
      expect(db.getSetting('loop_mode'), 'listLoop');

      queue.clear();
      expect(queue.queue, isEmpty);
      expect(queue.currentIndex, -1);
      expect(queue.queueContextId, isNull);
      expect(db.getPlayQueue(), isEmpty);
    });

    test('Fisher-Yates shuffle visits all N tracks with zero consecutive repeats across 4 full cycles', () {
      final tracks = List.generate(5, (i) => _track(i + 1));
      queue.seedForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);

      String prevId = queue.currentTrack!.id;
      for (var cycle = 0; cycle < 4; cycle++) {
        final cycleVisited = <String>{};
        if (cycle == 0) {
          cycleVisited.add(prevId);
        }
        final steps = cycle == 0 ? tracks.length - 1 : tracks.length;
        for (var step = 0; step < steps; step++) {
          final nextIdx = queue.resolveNextIndex();
          final nextId = queue.queue[nextIdx].id;
          expect(
            nextId,
            isNot(prevId),
            reason: 'Consecutive repeat at cycle $cycle step $step ($nextId)',
          );
          cycleVisited.add(nextId);
          queue.setCurrentIndex(nextIdx, persist: false);
          prevId = nextId;
        }
        expect(
          cycleVisited.length,
          tracks.length,
          reason: 'Cycle $cycle did not visit all ${tracks.length} unique tracks',
        );
      }
    });

    test('resolvePreviousIndex walks back along shuffle history', () {
      final tracks = List.generate(6, (i) => _track(i + 1));
      queue.seedForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);

      final firstIdx = queue.currentIndex;
      final secondIdx = queue.resolveNextIndex();
      queue.setCurrentIndex(secondIdx, persist: false);
      final thirdIdx = queue.resolveNextIndex();
      queue.setCurrentIndex(thirdIdx, persist: false);

      final backToSecond = queue.resolvePreviousIndex();
      expect(backToSecond, secondIdx);
      queue.setCurrentIndex(backToSecond, persist: false);
      final backToFirst = queue.resolvePreviousIndex();
      expect(backToFirst, firstIdx);
    });

    test('addToQueueNext in shuffle mode schedules the track immediately next', () {
      final tracks = List.generate(5, (i) => _track(i + 1));
      queue.seedForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);
      final curId = queue.currentTrack!.id;
      final target = _track(99);
      expect(target.id, isNot(curId));

      queue.addToQueueNext(target);
      final nextIdx = queue.resolveNextIndex();
      expect(queue.queue[nextIdx].id, target.id);
    });
  });

  group('PauseKeepAliveController', () {
    test('arm invokes onExpired after configured duration and cancel prevents firing', () async {
      var expiredCount = 0;
      final controller = PauseKeepAliveController(
        duration: const Duration(milliseconds: 50),
        onExpired: () => expiredCount += 1,
      );
      addTearDown(controller.dispose);

      controller.arm();
      expect(controller.isActive, isTrue);

      await Future<void>.delayed(const Duration(milliseconds: 20));
      controller.cancel();
      expect(controller.isActive, isFalse);

      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(expiredCount, 0);

      controller.arm();
      expect(controller.isActive, isTrue);
      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(controller.isActive, isFalse);
      expect(expiredCount, 1);
    });

    test('zero duration does not arm timer', () async {
      var expiredCount = 0;
      final controller = PauseKeepAliveController(
        duration: Duration.zero,
        onExpired: () => expiredCount += 1,
      );
      addTearDown(controller.dispose);

      controller.arm();
      expect(controller.isActive, isFalse);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(expiredCount, 0);
    });

    test('recordPendingResume and consumePendingResumeFor return stored position once for matching trackId', () {
      final controller = PauseKeepAliveController(
        duration: const Duration(minutes: 30),
        onExpired: () {},
      );
      addTearDown(controller.dispose);

      controller.recordPendingResume('wy_100', const Duration(seconds: 75));
      expect(controller.pendingResumeTrackId, 'wy_100');
      expect(controller.pendingResumePosition, const Duration(seconds: 75));

      // Mismatched track returns Duration.zero.
      expect(controller.consumePendingResumeFor('wy_200'), Duration.zero);

      // Matching track returns stored position once, then clears.
      expect(controller.consumePendingResumeFor('wy_100'), const Duration(seconds: 75));
      expect(controller.consumePendingResumeFor('wy_100'), Duration.zero);
      expect(controller.pendingResumeTrackId, isNull);
      expect(controller.pendingResumePosition, Duration.zero);

      // clearPendingResume resets state immediately.
      controller.recordPendingResume('wy_300', const Duration(seconds: 12));
      controller.clearPendingResume();
      expect(controller.consumePendingResumeFor('wy_300'), Duration.zero);
    });
  });

  group('PlaybackEngineAdapter normalization', () {
    test('JamesDspEngineAdapter.normalizeEvent maps all fields and sourceSeq losslessly', () {
      const evtWithError = JamesDspPlaybackEvent(
        playing: false,
        processingState: 'buffering',
        position: Duration(seconds: 12),
        bufferedPosition: Duration(seconds: 40),
        duration: Duration(minutes: 3, seconds: 25),
        sourceSeq: 7,
        error: 'decoder failure',
      );

      final normalized = JamesDspEngineAdapter.normalizeEvent(evtWithError);
      expect(normalized.playing, isFalse);
      expect(normalized.processingState, 'buffering');
      expect(normalized.position, const Duration(seconds: 12));
      expect(normalized.bufferedPosition, const Duration(seconds: 40));
      expect(normalized.duration, const Duration(minutes: 3, seconds: 25));
      expect(normalized.sourceSeq, 7);
      expect(normalized.errorMessage, 'decoder failure');

      const evtOk = JamesDspPlaybackEvent(
        playing: true,
        processingState: 'ready',
        position: Duration(seconds: 30),
        bufferedPosition: Duration(seconds: 90),
        duration: Duration(minutes: 4),
        sourceSeq: 8,
      );
      final normalizedOk = JamesDspEngineAdapter.normalizeEvent(evtOk);
      expect(normalizedOk.playing, isTrue);
      expect(normalizedOk.processingState, 'ready');
      expect(normalizedOk.sourceSeq, 8);
      expect(normalizedOk.errorMessage, isNull);
    });

    test('JustAudioEngineAdapter.mapJustAudioState maps every ProcessingState cleanly', () {
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.idle), 'idle');
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.loading), 'loading');
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.buffering), 'buffering');
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.ready), 'ready');
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.completed), 'completed');
    });
  });
}
