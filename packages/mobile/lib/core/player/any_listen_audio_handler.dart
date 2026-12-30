import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:just_audio/just_audio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'audio_session_coordinator.dart';
import 'background_keepalive.dart';
import 'jamesdsp_player_bridge.dart';
import 'loudness_normalizer.dart';
import 'pause_keep_alive_controller.dart';
import 'playback_engine_adapter.dart';
import 'playback_fsm.dart';
import 'playback_queue_controller.dart';
import 'playback_state_projector.dart';
import 'player_snapshot.dart';
import 'sound_effect_controller.dart';
import 'track_load_coordinator.dart';
import 'track_resolver.dart';

export 'player_snapshot.dart';

/// Thin OS media-service facade delegating FSM fencing, queue management,
/// pause keep-alive, AudioSession focus, state projection, and track loading.
class AnyListenAudioHandler extends BaseAudioHandler with QueueHandler, SeekHandler {
  static const Duration defaultPauseKeepAliveDuration = Duration(minutes: 30);

  factory AnyListenAudioHandler({
    required MobileDatabase db,
    required TrackResolver resolver,
    SoundEffectController? soundEffects,
    AudioPlayer? player,
    Duration pauseKeepAliveDuration = defaultPauseKeepAliveDuration,
    BackgroundKeepAliveService? keepAlive,
  }) {
    final fx = soundEffects ?? SoundEffectController(db: db);
    final audioPlayer = player ?? AudioPlayer(audioPipeline: fx.buildFallbackAudioPipeline());
    return AnyListenAudioHandler._(
      db: db,
      resolver: resolver,
      soundEffects: fx,
      fallbackAdapter: JustAudioEngineAdapter(player: audioPlayer),
      pauseKeepAliveDuration: pauseKeepAliveDuration,
      keepAlive: keepAlive ?? BackgroundKeepAliveService.instance,
    );
  }

  AnyListenAudioHandler._({
    required this.db,
    required this.resolver,
    required this.soundEffects,
    required this._fallbackAdapter,
    required this.pauseKeepAliveDuration,
    required this._keepAlive,
  }) : _queueController = PlaybackQueueController(db: db) {
    _keepAliveController = PauseKeepAliveController(
      duration: pauseKeepAliveDuration,
      onExpired: _onPauseKeepAliveExpired,
    );
    _sessionCoordinator = AudioSessionCoordinator(
      isPlaying: () => _engine?.isPlaying ?? false,
      onPause: pause,
      onPlay: play,
      onSetVolume: (vol) {
        _sessionVolumeFactor = vol.clamp(0.0, 1.0);
        unawaited(_applyNormalizedPlaybackVolume());
      },
    );
    _trackLoader = TrackLoadCoordinator(
      db: db, resolver: resolver, fsm: _fsm,
      queueController: _queueController, keepAliveController: _keepAliveController,
      stateProjector: _stateProjector, engineReady: () => _engineReady.future,
      getEngine: () => _engine, getSnapshot: () => _snapshot,
      emitSnapshot: _emit, syncQueue: _syncQueueToSnapshot,
      getMediaItem: () => mediaItem.value, setMediaItem: mediaItem.add,
      isDisposed: () => _disposed,
    );
    _init();
  }

  final MobileDatabase db;
  final TrackResolver resolver;
  final SoundEffectController soundEffects;
  final Duration pauseKeepAliveDuration;
  final BackgroundKeepAliveService _keepAlive;
  final MobilePlaybackFsm _fsm = MobilePlaybackFsm();
  final PlaybackQueueController _queueController;
  final PlaybackStateProjector _stateProjector = PlaybackStateProjector();
  final JamesDspEngineAdapter _jdspAdapter = JamesDspEngineAdapter();
  final JustAudioEngineAdapter _fallbackAdapter;
  final Completer<void> _engineReady = Completer<void>();
  final StreamController<PlayerSnapshot> _stateController =
      StreamController<PlayerSnapshot>.broadcast();
  late final PauseKeepAliveController _keepAliveController;
  late final AudioSessionCoordinator _sessionCoordinator;
  late final TrackLoadCoordinator _trackLoader;

  StreamSubscription<NormalizedEngineEvent>? _engineSub;
  StreamSubscription<SoundEffectState>? _fxSub;
  PlaybackEngineAdapter? _engine;
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  final LoudnessNormalizer _loudnessNormalizer = const LoudnessNormalizer();
  LoudnessNormalizationResult _activeLoudnessResult = LoudnessNormalizationResult.unity;
  double _sessionVolumeFactor = 1.0;
  String? _predictivePrefetchedKey;
  bool _disposed = false;

  PlayerSnapshot get snapshot => _snapshot;
  Stream<PlayerSnapshot> get snapshotStream => _stateController.stream;
  bool get hasActivePauseKeepAliveTimer => _keepAliveController.isActive;

  @visibleForTesting
  void armPauseKeepAliveTimerForTest() => _keepAliveController.arm();
  @visibleForTesting
  void cancelPauseKeepAliveTimerForTest() => _keepAliveController.cancel();
  @visibleForTesting
  void setPendingResumeForTest(String trackId, Duration position) =>
      _keepAliveController.recordPendingResume(trackId, position);
  @visibleForTesting
  Duration get pendingResumePositionForTest => _keepAliveController.pendingResumePosition;
  @visibleForTesting
  void seedQueueForTest(List<MusicTrack> tracks,
      {int currentIndex = 0, PlaybackLoopMode loopMode = PlaybackLoopMode.listLoop}) {
    _queueController.seedForTest(tracks, currentIndex: currentIndex, loopMode: loopMode);
    _syncQueueToSnapshot();
  }
  @visibleForTesting
  void setCurrentIndexForTest(int index) {
    if (_queueController.setCurrentIndex(index, persist: false)) {
      _emit(_snapshot.copyWith(currentIndex: _queueController.currentIndex));
    }
  }
  @visibleForTesting
  int computeNextIndexForTest() => _queueController.resolveNextIndex();
  @visibleForTesting
  int computePreviousIndexForTest() => _queueController.resolvePreviousIndex();
  @visibleForTesting
  void setActiveJdspSourceSeqForTest(int seq) => _fsm.setActiveSourceSeq(seq);
  @visibleForTesting
  void handleJamesDspEventForTest(JamesDspPlaybackEvent evt) =>
      _onEngineEvent(JamesDspEngineAdapter.normalizeEvent(evt));

  static AudioProcessingState mapProcessingStateForService(String state,
          {required bool isSwitchingTrack}) =>
      MobilePlaybackFsm.mapProcessingStateForService(state, isSwitchingTrack: isSwitchingTrack);

  void _emit(PlayerSnapshot next) {
    _snapshot = next;
    if (!_stateController.isClosed) _stateController.add(next);
  }

  void _syncQueueToSnapshot({bool clearQueueContext = false}) {
    final ctx = _queueController.queueContextId;
    _emit(_snapshot.copyWith(
      queue: _queueController.queue,
      currentIndex: _queueController.currentIndex,
      loopMode: _queueController.loopMode,
      queueContextId: ctx,
      clearQueueContext: clearQueueContext || ctx == null,
    ));
  }

  void _prefetchIfActive() {
    if (_queueController.currentIndex >= 0) {
      resolver.prefetchUpcoming(_queueController.queue, _queueController.currentIndex);
    }
  }

  void _resetPredictivePrefetch() {
    _predictivePrefetchedKey = null;
    resolver.cancelPredictiveNext();
  }

  void _maybeTriggerPredictiveNextPrefetch({
    required Duration position,
    required Duration duration,
    required bool isPlaying,
  }) {
    if (_disposed || _fsm.state.isSwitchingTrack) return;
    if (!shouldTriggerPredictivePrefetch(
      position: position,
      duration: duration,
      isPlaying: isPlaying,
    )) {
      return;
    }
    final cur = _queueController.currentTrack;
    final nextIdx = _queueController.peekNextIndex();
    if (cur == null || nextIdx < 0 || nextIdx >= _queueController.queue.length) return;
    final nextTrack = _queueController.queue[nextIdx];
    if (nextTrack.id == cur.id) return;
    final key = '${cur.id}->${nextTrack.id}';
    if (_predictivePrefetchedKey == key) return;
    _predictivePrefetchedKey = key;
    resolver.warmPredictiveNext(nextTrack);
  }

  Future<void> _applyNormalizedPlaybackVolume({ReplayGainMetadata? replayGain}) async {
    if (_disposed) return;
    final enabled = soundEffects.state.loudnessNormalizationEnabled;
    _activeLoudnessResult = _loudnessNormalizer.compute(
      enabled: enabled,
      replayGain: replayGain,
    );
    final isJdsp = _engine is JamesDspEngineAdapter;
    await soundEffects.applyLoudnessNormalizationResult(_activeLoudnessResult);
    final scaledVolume = _loudnessNormalizer.applyVolumeScale(
      _sessionVolumeFactor,
      _activeLoudnessResult,
      jamesDspHandlesBoost: isJdsp,
    );
    try {
      await _engine?.setVolume(scaledVolume);
    } catch (_) {}
  }

  Future<void> _onPauseKeepAliveExpired() async {
    if (_disposed || _fsm.state.isSwitchingTrack || (_engine?.isPlaying ?? false)) return;
    final currentTrack = _queueController.currentTrack;
    if (currentTrack != null && _snapshot.position > Duration.zero) {
      _keepAliveController.recordPendingResume(currentTrack.id, _snapshot.position);
      db.setSetting('queue_position_ms', _snapshot.position.inMilliseconds.toString());
    }
    CrashDiagnosticsService.instance.recordBreadcrumb(
        'player', 'pause keep-alive expired (${pauseKeepAliveDuration.inMinutes}m); releasing FGS');
    _fsm.markStopped();
    try { await _engine?.stop(); } catch (_) {}
    _emit(_snapshot.copyWith(isPlaying: false));
    _stateProjector.recordManualState(processingState: 'idle', playing: false);
    playbackState.add(playbackState.value
        .copyWith(playing: false, processingState: AudioProcessingState.idle));
    try { await super.stop(); } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> _init() async {
    final jdspOk = await _jdspAdapter.init();
    if (!_disposed && !jdspOk) await _fallbackAdapter.init();
    if (_disposed) {
      await _jdspAdapter.dispose();
      await _fallbackAdapter.dispose();
      if (!_engineReady.isCompleted) _engineReady.complete();
      return;
    }
    if (jdspOk) {
      _engine = _jdspAdapter;
      soundEffects.attachJamesDspBridge(_jdspAdapter.bridge);
      await _fallbackAdapter.dispose();
    } else {
      _engine = _fallbackAdapter;
      soundEffects.attachFallbackPlayer(_fallbackAdapter.player);
      await _jdspAdapter.dispose();
    }
    if (!_engineReady.isCompleted) _engineReady.complete();

    _queueController.restoreFromDb();
    _syncQueueToSnapshot();
    final cur = _queueController.currentTrack;
    if (cur != null) {
      unawaited(_trackLoader.loadMetadataAsync(cur, _queueController.currentIndex));
      resolver.claimPagePrefetch('restored_head', [cur], limit: 1);
    }

    await _sessionCoordinator.init();
    final eng = _engine;
    if (eng != null && !_disposed) _engineSub = eng.eventStream.listen(_onEngineEvent);
    if (!_disposed) {
      _fxSub = soundEffects.stream.listen((_) {
        unawaited(_applyNormalizedPlaybackVolume());
      });
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  void _onEngineEvent(NormalizedEngineEvent event) {
    if (_disposed || !_fsm.acceptEngineEvent(sourceSeq: event.sourceSeq)) return;
    final hasError = event.errorMessage != null && event.errorMessage!.isNotEmpty;
    final failedIdx = _queueController.currentIndex;
    var willAutoSkip = false;
    var nextIdxOnError = failedIdx;
    if (hasError) {
      if (_fsm.recordLoadErrorAndShouldAutoSkip() && failedIdx >= 0 && _queueController.queue.length > 1) {
        nextIdxOnError = _queueController.resolveNextIndex();
        willAutoSkip = nextIdxOnError != failedIdx;
        if (willAutoSkip) _fsm.markAutoSkipping();
      }
    } else {
      _fsm.onEngineState(processingState: event.processingState, playing: event.playing, sourceSeq: event.sourceSeq);
    }

    final effectivePlaying = hasError ? false : event.playing;
    final friendlyErr = hasError ? _trackLoader.reportEngineError(event.errorMessage) : null;
    final prevDur = _snapshot.duration;
    _emit(_snapshot.copyWith(
      isPlaying: effectivePlaying, position: event.position, bufferedPosition: event.bufferedPosition,
      duration: event.duration > Duration.zero ? event.duration : prevDur,
      resolveStatus: hasError ? PlaybackResolveStatus(stage: 'error', error: friendlyErr) : null,
    ));
    if (event.duration > Duration.zero && event.duration != prevDur) {
      final cur = mediaItem.value;
      if (cur != null) mediaItem.add(cur.copyWith(duration: event.duration));
    }

    final effectiveDuration = event.duration > Duration.zero ? event.duration : prevDur;
    if (effectivePlaying) {
      _keepAliveController.cancel();
      _maybeTriggerPredictiveNextPrefetch(
        position: event.position,
        duration: effectiveDuration,
        isPlaying: true,
      );
    } else if (!hasError && !_fsm.state.isSwitchingTrack &&
        event.processingState == 'ready' && !_keepAliveController.isActive) {
      _keepAliveController.arm();
    }

    final eng = _engine;
    if (_stateProjector.shouldBroadcastPlaybackState(event,
        effectivePlaying: effectivePlaying, isJamesDsp: eng is JamesDspEngineAdapter, hasError: hasError)) {
      playbackState.add(_stateProjector.buildPlaybackState(
        current: playbackState.value, event: event, effectivePlaying: effectivePlaying,
        isSwitchingTrack: _fsm.state.isSwitchingTrack,
        speed: eng is JustAudioEngineAdapter ? eng.player.speed : soundEffects.state.speed,
        queueIndex: failedIdx,
      ));
    }

    if (hasError) {
      if (willAutoSkip) {
        _trackLoader.scheduleAutoSkip(
          failedIdx: failedIdx, nextIdx: nextIdxOnError,
          generation: _fsm.state.switchGeneration, delay: const Duration(milliseconds: 200),
        );
      }
      return;
    }
    if (event.processingState == 'completed' &&
        !_fsm.state.isSwitchingTrack &&
        _fsm.markCompletedIfUnseen(event.sourceSeq)) {
      unawaited(_handleTrackCompleted());
    }
  }

  Future<void> playTracks(List<MusicTrack> tracks,
      {int startIndex = 0, String? queueContextId, bool skipKnownUnplayable = false}) async {
    _resetPredictivePrefetch();
    final idx = _queueController.playTracks(tracks,
        startIndex: startIndex,
        queueContextId: queueContextId,
        skipKnownUnplayable: skipKnownUnplayable,
        isUnplayable: resolver.isRecentlyUnplayable);
    if (idx < 0) return;
    _syncQueueToSnapshot(clearQueueContext: queueContextId == null);
    await _trackLoader.loadAndPlayIndex(idx, allowNegativeCache: skipKnownUnplayable);
    unawaited(_applyNormalizedPlaybackVolume());
  }

  void appendTracksToQueue(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (!_queueController.appendTracks(tracks, expectedContextId: expectedContextId)) return;
    _syncQueueToSnapshot();
    _prefetchIfActive();
  }

  void replaceUpcomingQueue(List<MusicTrack> freshTracks, {String? expectedContextId}) {
    if (!_queueController.replaceUpcoming(freshTracks, expectedContextId: expectedContextId)) return;
    _resetPredictivePrefetch();
    _syncQueueToSnapshot();
    _prefetchIfActive();
  }

  Future<void> playSingleTrack(MusicTrack track) async {
    _resetPredictivePrefetch();
    final cur = _queueController.queue;
    final existingIdx = cur.indexWhere((t) => t.id == track.id);
    final int targetIdx;
    if (existingIdx >= 0) {
      targetIdx = _queueController.playTracks(cur, startIndex: existingIdx);
    } else {
      final next = List<MusicTrack>.from(cur);
      final insertAt = (_queueController.currentIndex + 1).clamp(0, next.length);
      next.insert(insertAt, track);
      targetIdx = _queueController.playTracks(next, startIndex: insertAt);
    }
    _syncQueueToSnapshot(clearQueueContext: true);
    if (targetIdx >= 0) {
      await _trackLoader.loadAndPlayIndex(targetIdx);
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  /// Switches the active track to [candidate] seamlessly (preserving current playback
  /// position) and optionally persists the local per-track source preference.
  Future<void> switchCurrentTrackSource(
    MusicTrack candidate, {
    bool rememberPreference = true,
  }) async {
    final curIdx = _queueController.currentIndex;
    final currentTrack = _queueController.currentTrack;
    if (curIdx < 0 || currentTrack == null) return;
    final resumePos = _snapshot.position > const Duration(seconds: 2)
        ? _snapshot.position
        : null;
    if (rememberPreference) {
      resolver.preferenceStore.savePreference(
        originalTrack: currentTrack,
        candidate: candidate,
      );
    }
    _queueController.replaceTrackAt(curIdx, candidate);
    _syncQueueToSnapshot();
    await _trackLoader.loadAndPlayIndex(
      curIdx,
      resumePosition: resumePos,
      bypassPreference: !rememberPreference,
    );
  }

  void addToQueueNext(MusicTrack track) {
    _resetPredictivePrefetch();
    _queueController.addToQueueNext(track);
    _syncQueueToSnapshot();
  }

  void removeFromQueue(int index) {
    _resetPredictivePrefetch();
    final res = _queueController.removeAt(index);
    if (!res.changed) return;
    if (res.becameEmpty) unawaited(stop());
    _syncQueueToSnapshot();
    if (res.shouldReloadCurrent) unawaited(_trackLoader.loadAndPlayIndex(res.currentIndex));
  }

  void reorderQueue(int oldIndex, int newIndex) {
    _resetPredictivePrefetch();
    _queueController.reorder(oldIndex, newIndex);
    _syncQueueToSnapshot();
  }

  void clearQueue() {
    _resetPredictivePrefetch();
    unawaited(stop());
    _queueController.clear();
    _emit(_snapshot.copyWith(
      queue: const [], currentIndex: -1, clearQueueContext: true,
      position: Duration.zero, duration: Duration.zero,
      clearLyric: true, resolveStatus: const PlaybackResolveStatus(),
    ));
  }

  void cycleLoopMode() {
    _resetPredictivePrefetch();
    _queueController.cycleLoopMode();
    _emit(_snapshot.copyWith(loopMode: _queueController.loopMode));
  }

  Future<void> _handleTrackCompleted() async {
    if (_queueController.queue.isEmpty || _fsm.state.isSwitchingTrack) return;
    if (_queueController.loopMode == PlaybackLoopMode.singleLoop) {
      await seek(Duration.zero);
      await play();
      return;
    }
    await skipToNext();
  }

  @override
  Future<void> play() async {
    _keepAliveController.cancel();
    await _engineReady.future;
    final phase = _fsm.state.phase;
    if ((phase == MobilePlaybackPhase.idle || phase == MobilePlaybackPhase.stopped) &&
        _queueController.currentIndex >= 0) {
      final cur = _queueController.currentTrack;
      final pending =
          cur != null ? _keepAliveController.consumePendingResumeFor(cur.id) : Duration.zero;
      await _trackLoader.loadAndPlayIndex(_queueController.currentIndex,
          resumePosition: pending > Duration.zero ? pending : null);
      return;
    }
    _keepAliveController.clearPendingResume();
    await _engine?.play();
  }

  @override
  Future<void> pause() async {
    _keepAliveController.arm();
    await _engineReady.future;
    final eng = _engine;
    if (eng == null) return;
    final pos = eng.position;
    final curTrack = _queueController.currentTrack;
    if (pos > Duration.zero && curTrack != null) {
      _keepAliveController.recordPendingResume(curTrack.id, pos);
    }
    db.setSetting('queue_position_ms', pos.inMilliseconds.toString());
    await eng.pause();
  }

  @override
  Future<void> seek(Duration position) async {
    if (_keepAliveController.pendingResumeTrackId != null) {
      if (position <= Duration.zero) {
        _keepAliveController.clearPendingResume();
      } else {
        _keepAliveController.recordPendingResume(
            _keepAliveController.pendingResumeTrackId, position);
      }
    }
    await _engineReady.future;
    await _engine?.seek(position);
  }

  @override
  Future<void> skipToNext() async {
    _resetPredictivePrefetch();
    if (_queueController.queue.isNotEmpty) {
      await _trackLoader.loadAndPlayIndex(_queueController.resolveNextIndex());
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  @override
  Future<void> skipToPrevious() async {
    _resetPredictivePrefetch();
    if (_queueController.queue.isNotEmpty) {
      await _trackLoader.loadAndPlayIndex(_queueController.resolvePreviousIndex());
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  @override
  Future<void> skipToQueueItem(int index) async {
    _resetPredictivePrefetch();
    if (index >= 0 && index < _queueController.queue.length) {
      await _trackLoader.loadAndPlayIndex(index);
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  @override
  Future<void> stop() async {
    _resetPredictivePrefetch();
    _keepAliveController.cancel();
    _keepAliveController.clearPendingResume();
    _trackLoader.cancelActive('stopped');
    _fsm.markStopped();
    _stateProjector.reset();
    try { await _engine?.stop(); } catch (_) {}
    try { await super.stop(); } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> disposeHandler() async {
    _disposed = true;
    _resetPredictivePrefetch();
    _keepAliveController.dispose();
    _trackLoader.cancelActive('disposed');
    await _engineSub?.cancel();
    _engineSub = null;
    await _fxSub?.cancel();
    _fxSub = null;
    await _sessionCoordinator.dispose();
    await _jdspAdapter.dispose();
    await _fallbackAdapter.dispose();
    await _stateController.close();
  }
}
