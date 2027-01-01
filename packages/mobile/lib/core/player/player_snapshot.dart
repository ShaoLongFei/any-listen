import 'package:flutter/foundation.dart';

import '../models/music_models.dart';

/// Immutable UI-facing playback state snapshot emitted by [AnyListenAudioHandler].
@immutable
class PlayerSnapshot {
  const PlayerSnapshot({
    this.queue = const <MusicTrack>[],
    this.currentIndex = -1,
    this.queueContextId,
    this.isPlaying = false,
    this.position = Duration.zero,
    this.bufferedPosition = Duration.zero,
    this.duration = Duration.zero,
    this.loopMode = PlaybackLoopMode.listLoop,
    this.resolveStatus = const PlaybackResolveStatus(),
    this.lyric,
    this.isLyricLoading = false,
  });

  final List<MusicTrack> queue;
  final int currentIndex;
  final String? queueContextId;
  final bool isPlaying;
  final Duration position;
  final Duration bufferedPosition;
  final Duration duration;
  final PlaybackLoopMode loopMode;
  final PlaybackResolveStatus resolveStatus;
  final LyricData? lyric;
  final bool isLyricLoading;

  MusicTrack? get currentTrack =>
      (currentIndex >= 0 && currentIndex < queue.length) ? queue[currentIndex] : null;

  bool get isRoamActive =>
      queueContextId != null && queueContextId!.startsWith('roam:');

  PlayerSnapshot copyWith({
    List<MusicTrack>? queue,
    int? currentIndex,
    String? queueContextId,
    bool clearQueueContext = false,
    bool? isPlaying,
    Duration? position,
    Duration? bufferedPosition,
    Duration? duration,
    PlaybackLoopMode? loopMode,
    PlaybackResolveStatus? resolveStatus,
    LyricData? lyric,
    bool clearLyric = false,
    bool? isLyricLoading,
  }) {
    return PlayerSnapshot(
      queue: queue ?? this.queue,
      currentIndex: currentIndex ?? this.currentIndex,
      queueContextId:
          clearQueueContext ? null : (queueContextId ?? this.queueContextId),
      isPlaying: isPlaying ?? this.isPlaying,
      position: position ?? this.position,
      bufferedPosition: bufferedPosition ?? this.bufferedPosition,
      duration: duration ?? this.duration,
      loopMode: loopMode ?? this.loopMode,
      resolveStatus: resolveStatus ?? this.resolveStatus,
      lyric: clearLyric ? null : (lyric ?? this.lyric),
      isLyricLoading: isLyricLoading ?? this.isLyricLoading,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is PlayerSnapshot &&
          identical(queue, other.queue) &&
          currentIndex == other.currentIndex &&
          queueContextId == other.queueContextId &&
          isPlaying == other.isPlaying &&
          position == other.position &&
          bufferedPosition == other.bufferedPosition &&
          duration == other.duration &&
          loopMode == other.loopMode &&
          resolveStatus == other.resolveStatus &&
          lyric == other.lyric &&
          isLyricLoading == other.isLyricLoading;

  @override
  int get hashCode => Object.hash(
        identityHashCode(queue),
        currentIndex,
        queueContextId,
        isPlaying,
        position,
        bufferedPosition,
        duration,
        loopMode,
        resolveStatus,
        lyric,
        isLyricLoading,
      );
}
