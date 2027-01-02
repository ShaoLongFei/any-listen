import 'package:audio_service/audio_service.dart';

import '../models/music_models.dart';
import 'playback_engine_adapter.dart';
import 'playback_fsm.dart';

/// Projects [NormalizedEngineEvent] updates into OS [PlaybackState] while
/// suppressing redundant position/buffer broadcasts during steady playback.
class PlaybackStateProjector {
  static const Duration positionJumpThreshold = Duration(seconds: 1);
  static const Duration bufferedJumpThreshold = Duration(seconds: 2);

  EngineProcessingState? _lastState;
  bool? _lastPlaying;
  Duration? _lastBuffered;
  Duration _lastPosition = Duration.zero;
  DateTime? _lastBroadcastAt;
  double _lastSpeed = 1.0;
  int? _lastQueueIndex;
  String? _lastError;

  void reset() {
    _lastState = null;
    _lastPlaying = null;
    _lastBuffered = null;
    _lastPosition = Duration.zero;
    _lastBroadcastAt = null;
    _lastSpeed = 1.0;
    _lastQueueIndex = null;
    _lastError = null;
  }

  void recordManualState({
    required EngineProcessingState processingState,
    required bool playing,
  }) {
    _lastState = processingState;
    _lastPlaying = playing;
    _lastBroadcastAt = DateTime.now();
  }

  bool shouldBroadcastPlaybackState(
    NormalizedEngineEvent event, {
    required bool effectivePlaying,
    required bool isJamesDsp,
    required bool hasError,
    double speed = 1.0,
    int? queueIndex,
    DateTime? now,
  }) {
    if (hasError) return true;
    final stateChanged = event.processingState != _lastState ||
        effectivePlaying != _lastPlaying ||
        event.errorMessage != _lastError ||
        (speed - _lastSpeed).abs() > 0.001 ||
        queueIndex != _lastQueueIndex;
    if (stateChanged) return true;

    final prevBuf = _lastBuffered;
    if (prevBuf == null ||
        (event.bufferedPosition == Duration.zero && prevBuf > Duration.zero) ||
        (event.bufferedPosition - prevBuf).abs() >= bufferedJumpThreshold) {
      return true;
    }

    final currentNow = now ?? DateTime.now();
    final lastAt = _lastBroadcastAt;
    if (lastAt == null) return true;

    final elapsedMs = currentNow.difference(lastAt).inMilliseconds.clamp(0, 600000);
    final expectedPosition = effectivePlaying
        ? _lastPosition + Duration(milliseconds: (elapsedMs * _lastSpeed).round())
        : _lastPosition;
    return (event.position - expectedPosition).abs() >= positionJumpThreshold;
  }

  PlaybackState buildPlaybackState({
    required PlaybackState current,
    required NormalizedEngineEvent event,
    required bool effectivePlaying,
    required bool isSwitchingTrack,
    required double speed,
    required int? queueIndex,
    DateTime? now,
  }) {
    _lastState = event.processingState;
    _lastPlaying = effectivePlaying;
    _lastBuffered = event.bufferedPosition;
    _lastPosition = event.position;
    _lastBroadcastAt = now ?? DateTime.now();
    _lastSpeed = speed;
    _lastQueueIndex = queueIndex;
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
      queueIndex: (queueIndex != null && queueIndex >= 0) ? queueIndex : null,
    );
  }
}
