import 'package:audio_service/audio_service.dart';

import 'playback_engine_adapter.dart';
import 'playback_fsm.dart';

/// Projects [NormalizedEngineEvent] updates into OS [PlaybackState] while
/// throttling pure sub-second position ticks from non-JamesDSP engines.
class PlaybackStateProjector {
  static const Duration positionJumpThreshold = Duration(seconds: 1);

  String? _lastState;
  bool? _lastPlaying;
  Duration? _lastBuffered;
  Duration _lastPosition = Duration.zero;
  String? _lastError;

  void reset() {
    _lastState = null;
    _lastPlaying = null;
    _lastBuffered = null;
    _lastPosition = Duration.zero;
    _lastError = null;
  }

  void recordManualState({required String processingState, required bool playing}) {
    _lastState = processingState;
    _lastPlaying = playing;
  }

  bool shouldBroadcastPlaybackState(
    NormalizedEngineEvent event, {
    required bool effectivePlaying,
    required bool isJamesDsp,
    required bool hasError,
  }) {
    if (isJamesDsp || hasError) return true;
    final stateChanged = event.processingState != _lastState ||
        effectivePlaying != _lastPlaying ||
        event.bufferedPosition != _lastBuffered ||
        event.errorMessage != _lastError;
    if (stateChanged) return true;
    return (event.position - _lastPosition).abs() >= positionJumpThreshold;
  }

  PlaybackState buildPlaybackState({
    required PlaybackState current,
    required NormalizedEngineEvent event,
    required bool effectivePlaying,
    required bool isSwitchingTrack,
    required double speed,
    required int queueIndex,
  }) {
    _lastState = event.processingState;
    _lastPlaying = effectivePlaying;
    _lastBuffered = event.bufferedPosition;
    _lastPosition = event.position;
    _lastError = event.errorMessage;
    return current.copyWith(
      controls: [
        MediaControl.skipToPrevious,
        if (effectivePlaying) MediaControl.pause else MediaControl.play,
        MediaControl.skipToNext,
      ],
      systemActions: const {
        MediaAction.seek,
        MediaAction.seekForward,
        MediaAction.seekBackward,
      },
      androidCompactActionIndices: const [0, 1, 2],
      processingState: MobilePlaybackFsm.mapProcessingStateForService(
        event.processingState,
        isSwitchingTrack: isSwitchingTrack,
      ),
      playing: effectivePlaying,
      updatePosition: event.position,
      bufferedPosition: event.bufferedPosition,
      speed: speed,
      queueIndex: queueIndex >= 0 ? queueIndex : null,
    );
  }
}
