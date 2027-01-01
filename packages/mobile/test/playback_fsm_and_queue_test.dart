import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/jamesdsp_player_bridge.dart';
import 'package:koda_mobile/core/player/pause_keep_alive_controller.dart';
import 'package:koda_mobile/core/player/playback_engine_adapter.dart';
import 'package:koda_mobile/core/player/playback_fsm.dart';
import 'package:koda_mobile/core/player/playback_queue_controller.dart';
import 'package:koda_mobile/core/player/playback_state_projector.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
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

class _FakeAudioPlayer implements AudioPlayer {
  final StreamController<PlaybackEvent> playbackEvents = StreamController<PlaybackEvent>.broadcast();
  final StreamController<bool> playingEvents = StreamController<bool>.broadcast();
  final StreamController<Duration> positionEvents = StreamController<Duration>.broadcast();
  final StreamController<Duration> bufferedEvents = StreamController<Duration>.broadcast();
  final StreamController<Duration?> durationEvents = StreamController<Duration?>.broadcast();
  final StreamController<ProcessingState> stateEvents = StreamController<ProcessingState>.broadcast();

  bool currentPlaying = false;
  ProcessingState currentState = ProcessingState.idle;
  Duration currentPosition = Duration.zero;
  Duration currentBuffered = Duration.zero;
  Duration? currentDuration;
  Completer<Duration?>? pendingSetSource;
  Duration? nextSetSourceDuration;

  @override
  Stream<PlaybackEvent> get playbackEventStream => playbackEvents.stream;

  @override
  Stream<bool> get playingStream => playingEvents.stream;

  @override
  Stream<Duration> get positionStream => positionEvents.stream;

  @override
  Stream<Duration> get bufferedPositionStream => bufferedEvents.stream;

  @override
  Stream<Duration?> get durationStream => durationEvents.stream;

  @override
  Stream<ProcessingState> get processingStateStream => stateEvents.stream;

  @override
  bool get playing => currentPlaying;

  @override
  ProcessingState get processingState => currentState;

  @override
  Duration get position => currentPosition;

  @override
  Duration get bufferedPosition => currentBuffered;

  @override
  Duration? get duration => currentDuration;

  @override
  Future<Duration?> setAudioSource(
    AudioSource source, {
    bool preload = true,
    int? initialIndex,
    Duration? initialPosition,
  }) async {
    final completer = pendingSetSource;
    if (completer != null) {
      return completer.future;
    }
    return nextSetSourceDuration;
  }

  @override
  Future<void> dispose() async {
    await playbackEvents.close();
    await playingEvents.close();
    await positionEvents.close();
    await bufferedEvents.close();
    await durationEvents.close();
    await stateEvents.close();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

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
      fsm.onEngineState(processingState: EngineProcessingState.idle, playing: false, sourceSeq: seq1);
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
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: seq);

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
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: 2);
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
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: 2);
      expect(fsm.state.consecutiveLoadErrors, 0);
      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue); // 1 again
    });

    test('resolving fences prior-track events and preserves completedHandledSeq until new source loads', () {
      final fsm = MobilePlaybackFsm();
      fsm.setActiveSourceSeq(1);
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: 1);
      expect(fsm.markCompletedIfUnseen(1), isTrue);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue);
      expect(fsm.state.consecutiveLoadErrors, 1);

      // Begin switching before calling nextSourceSeq() / markLoadingSource().
      final gen = fsm.beginTrackSwitch();
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.isSwitchingTrack, isTrue);
      expect(fsm.state.completedHandledSeq, 1);

      // Old-track events with prior activeSourceSeq or 0 must be rejected.
      expect(fsm.acceptEngineEvent(sourceSeq: 1), isFalse);
      expect(fsm.acceptEngineEvent(sourceSeq: 0), isFalse);
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: 1);
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);
      expect(fsm.state.isSwitchingTrack, isTrue);
      expect(fsm.state.consecutiveLoadErrors, 1);

      expect(fsm.markCompletedIfUnseen(1), isFalse);
      expect(fsm.markCompletedIfUnseen(0), isFalse);
      expect(fsm.markCompletedIfUnseen(2), isFalse);
      expect(fsm.state.phase, MobilePlaybackPhase.resolving);

      // Cancelling the switch without loading a new source keeps old completedHandledSeq fenced.
      fsm.finishTrackSwitch(gen, scheduledAutoSkip: false);
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
      expect(fsm.markCompletedIfUnseen(1), isFalse);

      // Starting a new switch and loading a new sourceSeq clears completedHandledSeq.
      final gen2 = fsm.beginTrackSwitch();
      final seq2 = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen2, sourceSeq: seq2);
      expect(fsm.state.activeSourceSeq, 2);
      expect(fsm.state.completedHandledSeq, -1);
    });

    test('markAutoSkipping and markStopped update phase accurately and markStopped invalidates old switch', () {
      final fsm = MobilePlaybackFsm();
      final gen = fsm.beginTrackSwitch();
      fsm.markAutoSkipping();
      expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);
      expect(fsm.state.isSwitchingTrack, isTrue);

      fsm.markStopped();
      expect(fsm.state.phase, MobilePlaybackPhase.stopped);
      expect(fsm.state.isSwitchingTrack, isFalse);

      // Stale switch callbacks from before stop must not clobber stopped.
      fsm.markLoadingSource(generation: gen, sourceSeq: 5);
      expect(fsm.state.phase, MobilePlaybackPhase.stopped);
      fsm.finishTrackSwitch(gen, scheduledAutoSkip: true);
      expect(fsm.state.phase, MobilePlaybackPhase.stopped);
    });

    test('finishTrackSwitch preserves autoSkipping and loading when requested, and cancelAutoSkip clears autoSkipping', () {
      final fsm = MobilePlaybackFsm();
      final gen1 = fsm.beginTrackSwitch();
      final seq1 = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen1, sourceSeq: seq1);

      // Engine error enters autoSkipping while loadAndPlayIndex is still running.
      fsm.markAutoSkipping();
      fsm.finishTrackSwitch(gen1, scheduledAutoSkip: false);
      expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);

      // Aborted delayed skip clears autoSkipping for matching generation.
      fsm.cancelAutoSkip(gen1);
      expect(fsm.state.phase, MobilePlaybackPhase.idle);

      // keepLoading: true preserves engine loading state; keepLoading: false returns to idle.
      final gen2 = fsm.beginTrackSwitch();
      final seq2 = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen2, sourceSeq: seq2);
      fsm.finishTrackSwitch(gen2, scheduledAutoSkip: false, keepLoading: true);
      expect(fsm.state.phase, MobilePlaybackPhase.loading);

      fsm.finishTrackSwitch(gen2, scheduledAutoSkip: false, keepLoading: false);
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
    });

    test('autoSkipping ignores late non-error engine events and preserves consecutiveLoadErrors', () {
      final fsm = MobilePlaybackFsm();
      final gen = fsm.beginTrackSwitch();
      final seq = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen, sourceSeq: seq);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue);
      expect(fsm.recordLoadErrorAndShouldAutoSkip(), isTrue);
      expect(fsm.state.consecutiveLoadErrors, 2);

      fsm.markAutoSkipping();
      expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);

      for (final state in EngineProcessingState.values) {
        fsm.onEngineState(
          processingState: state,
          playing: state == EngineProcessingState.ready,
          sourceSeq: seq,
        );
        expect(fsm.state.phase, MobilePlaybackPhase.autoSkipping);
        expect(fsm.state.isSwitchingTrack, isTrue);
        expect(fsm.state.consecutiveLoadErrors, 2);
      }

      // Only cancelAutoSkip, beginTrackSwitch, or markStopped exits autoSkipping.
      fsm.cancelAutoSkip(gen);
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
      expect(fsm.state.consecutiveLoadErrors, 2);
    });

    test('buffering during loading preserves isSwitchingTrack for transient idle FGS protection', () {
      final fsm = MobilePlaybackFsm();
      final gen = fsm.beginTrackSwitch();
      final seq = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen, sourceSeq: seq);

      // Buffering before ready must keep loading phase active so isSwitchingTrack stays true.
      fsm.onEngineState(processingState: EngineProcessingState.buffering, playing: false, sourceSeq: seq);
      expect(fsm.state.phase, MobilePlaybackPhase.loading);
      expect(fsm.state.isSwitchingTrack, isTrue);

      // Subsequent transient idle still maps to AudioProcessingState.loading.
      fsm.onEngineState(processingState: EngineProcessingState.idle, playing: false, sourceSeq: seq);
      expect(fsm.state.phase, MobilePlaybackPhase.loading);
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(
          EngineProcessingState.idle,
          isSwitchingTrack: fsm.state.isSwitchingTrack,
        ),
        AudioProcessingState.loading,
      );

      // Once ready is reached, subsequent buffering transitions to buffering normally.
      fsm.onEngineState(processingState: EngineProcessingState.ready, playing: true, sourceSeq: seq);
      expect(fsm.state.phase, MobilePlaybackPhase.readyPlaying);
      expect(fsm.state.isSwitchingTrack, isFalse);

      fsm.onEngineState(processingState: EngineProcessingState.buffering, playing: true, sourceSeq: seq);
      expect(fsm.state.phase, MobilePlaybackPhase.buffering);
      expect(fsm.state.isSwitchingTrack, isFalse);
    });

    test('mapProcessingStateForService protects idle during active track switches', () {
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.idle, isSwitchingTrack: true),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.idle, isSwitchingTrack: false),
        AudioProcessingState.idle,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.loading, isSwitchingTrack: false),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.buffering, isSwitchingTrack: false),
        AudioProcessingState.buffering,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.ready, isSwitchingTrack: false),
        AudioProcessingState.ready,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.completed, isSwitchingTrack: false),
        AudioProcessingState.completed,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.fromWire('unknown'), isSwitchingTrack: true),
        AudioProcessingState.loading,
      );
      expect(
        MobilePlaybackFsm.mapProcessingStateForService(EngineProcessingState.fromWire('unknown'), isSwitchingTrack: false),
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
        isUnplayable: (id) => id == 'wy:1',
      );
      expect(startedIdx, 1);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy:2');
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
      expect(queue.queue.map((t) => t.id).toList(), ['wy:1', 'wy:2', 'wy:3', 'wy:4', 'wy:5']);

      // replaceUpcoming keeps 0..currentIndex and deduplicates against prefix.
      expect(
        queue.replaceUpcoming([_track(1), _track(6), _track(7)], expectedContextId: 'other'),
        isFalse,
      );
      expect(
        queue.replaceUpcoming([_track(1), _track(6), _track(7)], expectedContextId: 'roam:seed_1'),
        isTrue,
      );
      expect(queue.queue.map((t) => t.id).toList(), ['wy:1', 'wy:2', 'wy:6', 'wy:7']);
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
      expect(restored.queue.map((t) => t.id).toList(), ['wy:1', 'wy:2', 'wy:6', 'wy:7']);
      expect(restored.currentIndex, 2);
      expect(restored.currentTrack?.id, 'wy:6');
      expect(restored.loopMode, PlaybackLoopMode.singleLoop);
    });

    test('addToQueueNext handles before current, after current, and same as current', () {
      queue.seedForTest([_track(1), _track(2), _track(3), _track(4)], currentIndex: 2);
      expect(queue.currentTrack?.id, 'wy:3');

      // Before current (wy:1 at index 0 -> placed right after wy:3).
      queue.addToQueueNext(_track(1));
      expect(queue.queue.map((t) => t.id).toList(), ['wy:2', 'wy:3', 'wy:1', 'wy:4']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy:3');

      // After current (wy:4 at index 3 -> placed right after wy:3).
      queue.addToQueueNext(_track(4));
      expect(queue.queue.map((t) => t.id).toList(), ['wy:2', 'wy:3', 'wy:4', 'wy:1']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy:3');

      // Same as current (wy:3) is a no-op.
      queue.addToQueueNext(_track(3));
      expect(queue.queue.map((t) => t.id).toList(), ['wy:2', 'wy:3', 'wy:4', 'wy:1']);
      expect(queue.currentIndex, 1);
    });

    test('removeAt handles before, after, at current, out-of-bounds, and emptying', () {
      queue.seedForTest(
        [_track(1), _track(2), _track(3), _track(4)],
        currentIndex: 2,
        queueContextId: 'roam:seed_1',
      );

      // Out of bounds.
      expect(queue.removeAt(-1).changed, isFalse);
      expect(queue.removeAt(99).changed, isFalse);

      // Before current -> decrements currentIndex without reload.
      final rBefore = queue.removeAt(0);
      expect(rBefore.changed, isTrue);
      expect(rBefore.shouldReloadCurrent, isFalse);
      expect(rBefore.becameEmpty, isFalse);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy:3');

      // After current -> keeps currentIndex unchanged without reload.
      final rAfter = queue.removeAt(2);
      expect(rAfter.shouldReloadCurrent, isFalse);
      expect(queue.currentIndex, 1);
      expect(queue.queue.map((t) => t.id).toList(), ['wy:2', 'wy:3']);

      // At current (last element) -> clamps index and requests reload.
      final rAt = queue.removeAt(1);
      expect(rAt.shouldReloadCurrent, isTrue);
      expect(rAt.becameEmpty, isFalse);
      expect(queue.currentIndex, 0);
      expect(queue.currentTrack?.id, 'wy:2');
      expect(queue.queueContextId, 'roam:seed_1');

      // Removing final remaining item empties queue and clears queueContextId.
      final rLast = queue.removeAt(0);
      expect(rLast.becameEmpty, isTrue);
      expect(rLast.shouldReloadCurrent, isFalse);
      expect(queue.currentIndex, -1);
      expect(queue.queue, isEmpty);
      expect(queue.queueContextId, isNull);
      expect(queue.appendTracks([_track(9)], expectedContextId: 'roam:seed_1'), isFalse);
      expect(queue.queue, isEmpty);
      expect(db.getPlayQueue(), isEmpty);
    });

    test('reorder moves up, down, and preserves current track pointer', () {
      queue.seedForTest([_track(1), _track(2), _track(3), _track(4)], currentIndex: 1);
      expect(queue.currentTrack?.id, 'wy:2');

      // Move current track (index 1) down past index 3 (newIndex=4 per ReorderableListView).
      queue.reorder(1, 4);
      expect(queue.queue.map((t) => t.id).toList(), ['wy:1', 'wy:3', 'wy:4', 'wy:2']);
      expect(queue.currentIndex, 3);
      expect(queue.currentTrack?.id, 'wy:2');

      // Move wy:4 (index 2) up to index 0.
      queue.reorder(2, 0);
      expect(queue.queue.map((t) => t.id).toList(), ['wy:4', 'wy:1', 'wy:3', 'wy:2']);
      expect(queue.currentIndex, 3);

      // Move wy:2 (index 3) up to index 1.
      queue.reorder(3, 1);
      expect(queue.queue.map((t) => t.id).toList(), ['wy:4', 'wy:2', 'wy:1', 'wy:3']);
      expect(queue.currentIndex, 1);
      expect(queue.currentTrack?.id, 'wy:2');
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

    test('updateTrackAt enriches metadata in place and survives append/reorder without disturbing index or shuffle', () {
      final tracks = List.generate(4, (i) => _track(i + 1));
      queue.seedForTest(tracks, currentIndex: 1, loopMode: PlaybackLoopMode.shuffle);
      final expectedNextId = queue.queue[queue.resolveNextIndex()].id;

      // Rejects out-of-bounds and mismatched track id.
      expect(queue.updateTrackAt(-1, _track(2)), isFalse);
      expect(queue.updateTrackAt(9, _track(2)), isFalse);
      expect(queue.updateTrackAt(1, _track(99)), isFalse);

      // Enriches matching track in place.
      final enriched = _track(2).copyWith(picUrl: 'https://img.example.com/song2.jpg');
      expect(queue.updateTrackAt(1, enriched), isTrue);
      expect(queue.queue[1].picUrl, 'https://img.example.com/song2.jpg');
      expect(queue.currentIndex, 1);
      expect(queue.queue[queue.resolveNextIndex()].id, expectedNextId);

      // Survives subsequent appendTracks and reorder.
      expect(queue.appendTracks([_track(5)]), isTrue);
      queue.reorder(1, 0);
      expect(queue.currentIndex, 0);
      expect(queue.queue[0].id, 'wy:2');
      expect(queue.queue[0].picUrl, 'https://img.example.com/song2.jpg');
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

    test('AnyListenAudioHandler.pause at Duration.zero preserves existing pending resume position', () async {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_pause_zero_');
      final db = MobileDatabase.open(':memory:');
      addTearDown(() {
        db.close();
        if (tmpDir.existsSync()) tmpDir.deleteSync(recursive: true);
      });
      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: LxSourcePool(loadAsset: (_) async => ''),
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: AudioCacheProxy(cacheDirPath: tmpDir.path),
      );
      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.seedQueueForTest([_track(1)], currentIndex: 0);
      handler.setPendingResumeForTest('wy:1', const Duration(minutes: 1, seconds: 45));
      try {
        await handler.pause();
      } catch (_) {}
      expect(handler.pendingResumePositionForTest, const Duration(minutes: 1, seconds: 45));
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
      expect(normalized.processingState, EngineProcessingState.buffering);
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
      expect(normalizedOk.processingState, EngineProcessingState.ready);
      expect(normalizedOk.sourceSeq, 8);
      expect(normalizedOk.errorMessage, isNull);
    });

    test('JustAudioEngineAdapter.mapJustAudioState maps every ProcessingState cleanly', () {
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.idle), EngineProcessingState.idle);
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.loading), EngineProcessingState.loading);
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.buffering), EngineProcessingState.buffering);
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.ready), EngineProcessingState.ready);
      expect(JustAudioEngineAdapter.mapJustAudioState(ProcessingState.completed), EngineProcessingState.completed);
    });

    test('JustAudioEngineAdapter.setSource suppresses pre-switch events and stale completed', () async {
      final fakePlayer = _FakeAudioPlayer();
      final adapter = JustAudioEngineAdapter(player: fakePlayer);
      addTearDown(adapter.dispose);
      await adapter.init();

      final events = <NormalizedEngineEvent>[];
      final sub = adapter.eventStream.listen(events.add);
      addTearDown(sub.cancel);

      // Previous track (sourceSeq 1) reaches completed.
      fakePlayer.currentState = ProcessingState.completed;
      fakePlayer.currentPlaying = false;
      fakePlayer.currentDuration = const Duration(minutes: 3);
      fakePlayer.stateEvents.add(ProcessingState.completed);
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(1));
      expect(events.single.processingState, EngineProcessingState.completed);
      expect(events.single.sourceSeq, 0);

      // Begin switching to sourceSeq 2 while setAudioSource is still pending.
      final swapCompleter = Completer<Duration?>();
      fakePlayer.pendingSetSource = swapCompleter;
      final setSourceFuture = adapter.setSource(
        url: 'https://example.com/track2.mp3',
        sourceSeq: 2,
      );

      // Pre-switch stream ticks during the swap must NOT be stamped with sourceSeq 2.
      fakePlayer.currentPlaying = true;
      fakePlayer.playingEvents.add(true);
      fakePlayer.currentPosition = const Duration(seconds: 179);
      fakePlayer.positionEvents.add(const Duration(seconds: 179));
      fakePlayer.currentBuffered = const Duration(seconds: 180);
      fakePlayer.bufferedEvents.add(const Duration(seconds: 180));
      fakePlayer.stateEvents.add(ProcessingState.completed);
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(1));

      // Complete setAudioSource while player is still momentarily reporting completed.
      swapCompleter.complete(const Duration(minutes: 4));
      await setSourceFuture;
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(1));

      // Stale completed after setAudioSource resolves is still suppressed until state leaves completed.
      fakePlayer.stateEvents.add(ProcessingState.completed);
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(1));

      // Transition to ready lifts the guard and emits with sourceSeq 2.
      fakePlayer.currentState = ProcessingState.ready;
      fakePlayer.currentPlaying = true;
      fakePlayer.currentPosition = Duration.zero;
      fakePlayer.stateEvents.add(ProcessingState.ready);
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(2));
      expect(events.last.processingState, EngineProcessingState.ready);
      expect(events.last.sourceSeq, 2);
      expect(events.last.duration, const Duration(minutes: 4));

      // Subsequent genuine completion for sourceSeq 2 is emitted normally.
      fakePlayer.currentState = ProcessingState.completed;
      fakePlayer.currentPlaying = false;
      fakePlayer.stateEvents.add(ProcessingState.completed);
      await Future<void>.delayed(Duration.zero);
      expect(events, hasLength(3));
      expect(events.last.processingState, EngineProcessingState.completed);
      expect(events.last.sourceSeq, 2);
    });
  });

  group('Playback UX regression guards', () {
    test('MobilePlaybackFsm.markErrorIdle exits loading deadlock on terminal error', () {
      final fsm = MobilePlaybackFsm();
      final gen = fsm.beginTrackSwitch();
      final seq = fsm.nextSourceSeq();
      fsm.markLoadingSource(generation: gen, sourceSeq: seq);
      fsm.finishTrackSwitch(gen, scheduledAutoSkip: false, keepLoading: true);
      expect(fsm.state.phase, MobilePlaybackPhase.loading);
      expect(fsm.state.isSwitchingTrack, isTrue);

      fsm.markErrorIdle();
      expect(fsm.state.phase, MobilePlaybackPhase.idle);
      expect(fsm.state.isSwitchingTrack, isFalse);
    });

    test('PlaybackStateProjector suppresses steady 200ms JamesDSP ticks and broadcasts on seek/speed/buffer jump', () {
      final projector = PlaybackStateProjector();
      final t0 = DateTime(2027, 1, 1, 12, 0, 0);
      final initial = const NormalizedEngineEvent(
        playing: true,
        processingState: EngineProcessingState.ready,
        position: Duration(seconds: 10),
        bufferedPosition: Duration(seconds: 30),
        duration: Duration(minutes: 3),
        sourceSeq: 1,
      );
      expect(
        projector.shouldBroadcastPlaybackState(
          initial,
          effectivePlaying: true,
          isJamesDsp: true,
          hasError: false,
          speed: 1.0,
          queueIndex: 0,
          now: t0,
        ),
        isTrue,
      );
      projector.buildPlaybackState(
        current: PlaybackState(),
        event: initial,
        effectivePlaying: true,
        isSwitchingTrack: false,
        speed: 1.0,
        queueIndex: 0,
        now: t0,
      );

      // 200ms later, position advanced 200ms steadily -> MUST NOT broadcast!
      final steadyTick = const NormalizedEngineEvent(
        playing: true,
        processingState: EngineProcessingState.ready,
        position: Duration(milliseconds: 10200),
        bufferedPosition: Duration(milliseconds: 30500),
        duration: Duration(minutes: 3),
        sourceSeq: 1,
      );
      expect(
        projector.shouldBroadcastPlaybackState(
          steadyTick,
          effectivePlaying: true,
          isJamesDsp: true,
          hasError: false,
          speed: 1.0,
          queueIndex: 0,
          now: t0.add(const Duration(milliseconds: 200)),
        ),
        isFalse,
      );

      // User seeks +15s -> MUST broadcast!
      final seekTick = const NormalizedEngineEvent(
        playing: true,
        processingState: EngineProcessingState.ready,
        position: Duration(seconds: 25),
        bufferedPosition: Duration(seconds: 30),
        duration: Duration(minutes: 3),
        sourceSeq: 1,
      );
      expect(
        projector.shouldBroadcastPlaybackState(
          seekTick,
          effectivePlaying: true,
          isJamesDsp: true,
          hasError: false,
          speed: 1.0,
          queueIndex: 0,
          now: t0.add(const Duration(milliseconds: 400)),
        ),
        isTrue,
      );
    });

    test('PlaybackQueueController.peekUpcomingTracks honors shuffle bag and returns empty on singleLoop', () {
      final tmpDir = Directory.systemTemp.createTempSync('koda_peek_upcoming_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open('${tmpDir.path}/q.sqlite');
      addTearDown(db.close);

      final qc = PlaybackQueueController(db: db, rng: Random(7));
      final tracks = [for (var i = 0; i < 6; i++) _track(i)];

      qc.seedForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.singleLoop);
      expect(qc.peekUpcomingTracks(5), isEmpty);

      qc.seedForTest(tracks, currentIndex: 0, loopMode: PlaybackLoopMode.shuffle);
      final peeked = qc.peekUpcomingTracks(3);
      expect(peeked, hasLength(3));
      final firstNextIdx = qc.resolveNextIndex();
      expect(peeked.first.id, tracks[firstNextIdx].id);
    });

    test('LyricData.parseLrc matches skewed translations/romanizations within 300ms and applies [offset:]', () {
      const raw = '''
[offset:200]
[00:10.00]Hello world
[00:20.50]Second line
''';
      const tRaw = '''
[00:10.12]你好世界
[00:20.38]第二行
''';
      const rRaw = '''
[00:10.05]ha lo wo ru do
''';
      final lines = LyricData.parseLrc(raw, tRaw, rRaw);
      expect(lines, hasLength(2));
      expect(lines[0].time, const Duration(milliseconds: 10200));
      expect(lines[0].translation, '你好世界');
      expect(lines[0].romanization, 'ha lo wo ru do');
      expect(lines[1].translation, '第二行');
      expect(lines[1].romanization, isNull);
    });
  });
}
