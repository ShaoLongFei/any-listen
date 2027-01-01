import 'package:audio_service/audio_service.dart';

import '../models/music_models.dart';

/// Explicit playback lifecycle phases for the mobile audio handler.
enum MobilePlaybackPhase {
  idle,
  resolving,
  loading,
  buffering,
  readyPlaying,
  readyPaused,
  completed,
  autoSkipping,
  stopped,
}

/// Immutable snapshot of [MobilePlaybackFsm] state.
class MobilePlaybackState {
  const MobilePlaybackState({
    this.phase = MobilePlaybackPhase.idle,
    this.activeSourceSeq = 0,
    this.switchGeneration = 0,
    this.consecutiveLoadErrors = 0,
    this.completedHandledSeq = -1,
  });

  final MobilePlaybackPhase phase;
  final int activeSourceSeq;
  final int switchGeneration;
  final int consecutiveLoadErrors;
  final int completedHandledSeq;

  /// True while resolving, loading a new source, or waiting for a scheduled auto-skip.
  bool get isSwitchingTrack =>
      phase == MobilePlaybackPhase.resolving ||
      phase == MobilePlaybackPhase.loading ||
      phase == MobilePlaybackPhase.autoSkipping;

  MobilePlaybackState copyWith({
    MobilePlaybackPhase? phase,
    int? activeSourceSeq,
    int? switchGeneration,
    int? consecutiveLoadErrors,
    int? completedHandledSeq,
  }) {
    return MobilePlaybackState(
      phase: phase ?? this.phase,
      activeSourceSeq: activeSourceSeq ?? this.activeSourceSeq,
      switchGeneration: switchGeneration ?? this.switchGeneration,
      consecutiveLoadErrors: consecutiveLoadErrors ?? this.consecutiveLoadErrors,
      completedHandledSeq: completedHandledSeq ?? this.completedHandledSeq,
    );
  }
}

/// Pure finite state machine fencing track-switch generations, engine `sourceSeq`
/// events, duplicate completions, and consecutive load errors.
class MobilePlaybackFsm {
  static const int maxConsecutiveLoadErrors = 4;

  MobilePlaybackState _state = const MobilePlaybackState();

  MobilePlaybackState get state => _state;

  /// Begins a track switch and returns its unique generation token.
  /// Pass [resetErrors] as `true` for manual switches and `false` for auto-skips.
  /// Does not reset `completedHandledSeq` so prior-track completions stay fenced
  /// until a new `sourceSeq` is loaded via [nextSourceSeq] / [markLoadingSource].
  int beginTrackSwitch({bool resetErrors = false}) {
    final nextGen = _state.switchGeneration + 1;
    _state = _state.copyWith(
      phase: MobilePlaybackPhase.resolving,
      switchGeneration: nextGen,
      consecutiveLoadErrors: resetErrors ? 0 : _state.consecutiveLoadErrors,
    );
    return nextGen;
  }

  /// Sets the active engine source sequence number, fencing stale events.
  void setActiveSourceSeq(int seq) {
    _state = _state.copyWith(
      activeSourceSeq: seq,
      completedHandledSeq: seq != _state.activeSourceSeq ? -1 : _state.completedHandledSeq,
    );
  }

  /// Allocates and activates the next monotonic engine source sequence number.
  int nextSourceSeq() {
    final nextSeq = _state.activeSourceSeq + 1;
    _state = _state.copyWith(
      activeSourceSeq: nextSeq,
      completedHandledSeq: -1,
    );
    return nextSeq;
  }

  /// Transitions to [MobilePlaybackPhase.loading] if [generation] is still current.
  void markLoadingSource({required int generation, required int sourceSeq}) {
    if (generation != _state.switchGeneration) return;
    _state = _state.copyWith(
      phase: MobilePlaybackPhase.loading,
      activeSourceSeq: sourceSeq,
      completedHandledSeq: -1,
    );
  }

  /// Completes a track switch when [generation] matches the active switch.
  /// Never clobbers [MobilePlaybackPhase.autoSkipping] back to `idle`.
  /// When [keepLoading] is `true` and the phase is `loading`, preserves `loading`
  /// so a subsequent `play()` does not restart the active source load.
  void finishTrackSwitch(
    int generation, {
    required bool scheduledAutoSkip,
    bool keepLoading = false,
  }) {
    if (generation != _state.switchGeneration) return;
    if (scheduledAutoSkip || _state.phase == MobilePlaybackPhase.autoSkipping) {
      _state = _state.copyWith(phase: MobilePlaybackPhase.autoSkipping);
      return;
    }
    if (keepLoading && _state.phase == MobilePlaybackPhase.loading) {
      return;
    }
    if (_state.phase == MobilePlaybackPhase.resolving ||
        _state.phase == MobilePlaybackPhase.loading) {
      _state = _state.copyWith(phase: MobilePlaybackPhase.idle);
    }
  }

  /// Clears [MobilePlaybackPhase.autoSkipping] back to `idle` when a scheduled
  /// delayed skip for [generation] is aborted without starting a new switch.
  void cancelAutoSkip(int generation) {
    if (generation != _state.switchGeneration) return;
    if (_state.phase == MobilePlaybackPhase.autoSkipping) {
      _state = _state.copyWith(phase: MobilePlaybackPhase.idle);
    }
  }

  /// Returns `false` when an event carries a stale/mismatched `sourceSeq`, or when
  /// a prior/unsequenced event (`sourceSeq <= activeSourceSeq`) arrives during
  /// [MobilePlaybackPhase.resolving] before a new source is loaded.
  /// Outside `resolving`, events with `sourceSeq == 0` (unsequenced engines) are allowed.
  bool acceptEngineEvent({required int sourceSeq}) {
    if (_state.phase == MobilePlaybackPhase.resolving &&
        sourceSeq <= _state.activeSourceSeq) {
      return false;
    }
    if (_state.activeSourceSeq > 0 && sourceSeq > 0 && sourceSeq != _state.activeSourceSeq) {
      return false;
    }
    return true;
  }

  /// Marks [sourceSeq] as completed and returns `true` only once until a
  /// non-completed engine state resets completion handling (e.g. single-loop replay).
  /// Always rejects completions while [MobilePlaybackPhase.resolving].
  bool markCompletedIfUnseen(int sourceSeq) {
    if (_state.phase == MobilePlaybackPhase.resolving) return false;
    if (!acceptEngineEvent(sourceSeq: sourceSeq)) return false;
    if (_state.completedHandledSeq == sourceSeq) return false;
    _state = _state.copyWith(
      phase: MobilePlaybackPhase.completed,
      completedHandledSeq: sourceSeq,
    );
    return true;
  }

  /// Applies a normalized engine processing-state report if allowed by `sourceSeq` fencing.
  void onEngineState({
    required EngineProcessingState processingState,
    required bool playing,
    required int sourceSeq,
  }) {
    if (!acceptEngineEvent(sourceSeq: sourceSeq)) return;
    if (_state.phase == MobilePlaybackPhase.autoSkipping) return;

    final nextCompletedHandledSeq =
        processingState == EngineProcessingState.completed
            ? _state.completedHandledSeq
            : -1;

    switch (processingState) {
      case EngineProcessingState.idle:
        if (_state.isSwitchingTrack || _state.phase == MobilePlaybackPhase.stopped) {
          _state = _state.copyWith(completedHandledSeq: nextCompletedHandledSeq);
        } else {
          _state = _state.copyWith(
            phase: MobilePlaybackPhase.idle,
            completedHandledSeq: nextCompletedHandledSeq,
          );
        }
        break;
      case EngineProcessingState.loading:
        _state = _state.copyWith(
          phase: MobilePlaybackPhase.loading,
          completedHandledSeq: nextCompletedHandledSeq,
        );
        break;
      case EngineProcessingState.buffering:
        _state = _state.copyWith(
          phase: _state.phase == MobilePlaybackPhase.loading
              ? MobilePlaybackPhase.loading
              : MobilePlaybackPhase.buffering,
          completedHandledSeq: nextCompletedHandledSeq,
        );
        break;
      case EngineProcessingState.ready:
        _state = _state.copyWith(
          phase: playing ? MobilePlaybackPhase.readyPlaying : MobilePlaybackPhase.readyPaused,
          consecutiveLoadErrors: 0,
          completedHandledSeq: -1,
        );
        break;
      case EngineProcessingState.completed:
        if (!_state.isSwitchingTrack) {
          _state = _state.copyWith(phase: MobilePlaybackPhase.completed);
        }
        break;
    }
  }

  /// Increments `consecutiveLoadErrors` and returns whether auto-skip is allowed.
  /// Allows errors 1..[maxConsecutiveLoadErrors] and stops on error 5+.
  bool recordLoadErrorAndShouldAutoSkip() {
    final nextErrors = _state.consecutiveLoadErrors + 1;
    _state = _state.copyWith(consecutiveLoadErrors: nextErrors);
    return nextErrors <= maxConsecutiveLoadErrors;
  }

  void markAutoSkipping() {
    _state = _state.copyWith(phase: MobilePlaybackPhase.autoSkipping);
  }

  /// Exits `loading`/`resolving` on a terminal error (when auto-skip will not run)
  /// so subsequent user `play()` calls reload the track instead of deadlocking.
  void markErrorIdle() {
    _state = _state.copyWith(
      phase: MobilePlaybackPhase.idle,
      completedHandledSeq: -1,
    );
  }

  void markStopped() {
    _state = _state.copyWith(
      phase: MobilePlaybackPhase.stopped,
      switchGeneration: _state.switchGeneration + 1,
      completedHandledSeq: -1,
    );
  }

  /// Maps typed [EngineProcessingState] to [AudioProcessingState], disguising
  /// transient `idle` states as `loading` while a track switch is active to protect the FGS.
  static AudioProcessingState mapProcessingStateForService(
    EngineProcessingState rawState, {
    required bool isSwitchingTrack,
  }) {
    return switch (rawState) {
      EngineProcessingState.idle =>
        isSwitchingTrack ? AudioProcessingState.loading : AudioProcessingState.idle,
      EngineProcessingState.loading => AudioProcessingState.loading,
      EngineProcessingState.buffering => AudioProcessingState.buffering,
      EngineProcessingState.ready => AudioProcessingState.ready,
      EngineProcessingState.completed => AudioProcessingState.completed,
    };
  }
}
