import 'dart:async';
import 'dart:math';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:dio/dio.dart';
import 'package:just_audio/just_audio.dart';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'track_resolver.dart';

class PlayerSnapshot {
  const PlayerSnapshot({
    this.queue = const [],
    this.currentIndex = -1,
    this.queueContextId,
    this.isPlaying = false,
    this.position = Duration.zero,
    this.bufferedPosition = Duration.zero,
    this.duration = Duration.zero,
    this.loopMode = PlaybackLoopMode.listLoop,
    this.resolveStatus = const PlaybackResolveStatus(),
    this.lyric,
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
  }) {
    return PlayerSnapshot(
      queue: queue ?? this.queue,
      currentIndex: currentIndex ?? this.currentIndex,
      queueContextId: clearQueueContext ? null : (queueContextId ?? this.queueContextId),
      isPlaying: isPlaying ?? this.isPlaying,
      position: position ?? this.position,
      bufferedPosition: bufferedPosition ?? this.bufferedPosition,
      duration: duration ?? this.duration,
      loopMode: loopMode ?? this.loopMode,
      resolveStatus: resolveStatus ?? this.resolveStatus,
      lyric: clearLyric ? null : (lyric ?? this.lyric),
    );
  }
}

/// Native OS media-service audio handler backed by `just_audio`
/// (Media3/ExoPlayer on Android, AVPlayer on iOS) + `audio_session` focus management.
class AnyListenAudioHandler extends BaseAudioHandler with QueueHandler, SeekHandler {
  AnyListenAudioHandler({
    required this.db,
    required this.resolver,
    AudioPlayer? player,
  }) : _player = player ?? AudioPlayer() {
    _init();
  }

  final MobileDatabase db;
  final TrackResolver resolver;
  final AudioPlayer _player;

  final StreamController<PlayerSnapshot> _stateController =
      StreamController<PlayerSnapshot>.broadcast();
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  CancelToken? _activeResolveCancel;
  bool _resumeAfterTransientInterruption = false;
  int _consecutiveLoadErrors = 0;
  final Random _rng = Random();

  PlayerSnapshot get snapshot => _snapshot;
  Stream<PlayerSnapshot> get snapshotStream => _stateController.stream;

  void _emit(PlayerSnapshot next) {
    _snapshot = next;
    if (!_stateController.isClosed) {
      _stateController.add(next);
    }
  }

  Future<void> _init() async {
    // 1. Restore saved queue and loop mode from SQLite
    final savedQueue = db.getPlayQueue();
    final savedIndex = int.tryParse(db.getSetting('queue_current_index') ?? '') ?? 0;
    final savedLoop = db.getSetting('loop_mode') ?? 'listLoop';
    final loopMode = PlaybackLoopMode.values.firstWhere(
      (m) => m.name == savedLoop,
      orElse: () => PlaybackLoopMode.listLoop,
    );
    _emit(
      _snapshot.copyWith(
        queue: savedQueue,
        currentIndex: savedQueue.isEmpty ? -1 : savedIndex.clamp(0, savedQueue.length - 1),
        loopMode: loopMode,
      ),
    );

    // 2. Configure OS AudioSession (audio focus, ducking, headphone unplug pause)
    try {
      final session = await AudioSession.instance;
      await session.configure(const AudioSessionConfiguration.music());
      session.interruptionEventStream.listen((event) {
        if (event.begin) {
          switch (event.type) {
            case AudioInterruptionType.duck:
              _player.setVolume(0.35);
              break;
            case AudioInterruptionType.pause:
            case AudioInterruptionType.unknown:
              _resumeAfterTransientInterruption = _player.playing;
              pause();
              break;
          }
        } else {
          switch (event.type) {
            case AudioInterruptionType.duck:
              _player.setVolume(1.0);
              break;
            case AudioInterruptionType.pause:
              if (_resumeAfterTransientInterruption) {
                _resumeAfterTransientInterruption = false;
                play();
              }
              break;
            case AudioInterruptionType.unknown:
              _resumeAfterTransientInterruption = false;
              break;
          }
        }
      });
      session.becomingNoisyEventStream.listen((_) {
        pause();
      });
    } catch (_) {
      // Safe fallback in unit tests without platform audio session plugin
    }

    // 3. Mirror just_audio streams into OS MediaSession & app snapshot
    _player.playbackEventStream.listen(_broadcastPlaybackState);
    _player.playingStream.listen((playing) {
      _emit(_snapshot.copyWith(isPlaying: playing));
    });
    _player.positionStream.listen((pos) {
      _emit(_snapshot.copyWith(position: pos));
    });
    _player.bufferedPositionStream.listen((buf) {
      _emit(_snapshot.copyWith(bufferedPosition: buf));
    });
    _player.durationStream.listen((dur) {
      if (dur != null) {
        _emit(_snapshot.copyWith(duration: dur));
        final cur = mediaItem.value;
        if (cur != null) {
          mediaItem.add(cur.copyWith(duration: dur));
        }
      }
    });
    _player.processingStateStream.listen((state) {
      if (state == ProcessingState.completed) {
        unawaited(_handleTrackCompleted());
      }
    });
  }

  void _broadcastPlaybackState(PlaybackEvent event) {
    final playing = _player.playing;
    playbackState.add(
      playbackState.value.copyWith(
        controls: [
          MediaControl.skipToPrevious,
          if (playing) MediaControl.pause else MediaControl.play,
          MediaControl.skipToNext,
        ],
        systemActions: const {
          MediaAction.seek,
          MediaAction.seekForward,
          MediaAction.seekBackward,
        },
        androidCompactActionIndices: const [0, 1, 2],
        processingState: switch (_player.processingState) {
          ProcessingState.idle => AudioProcessingState.idle,
          ProcessingState.loading => AudioProcessingState.loading,
          ProcessingState.buffering => AudioProcessingState.buffering,
          ProcessingState.ready => AudioProcessingState.ready,
          ProcessingState.completed => AudioProcessingState.completed,
        },
        playing: playing,
        updatePosition: _player.position,
        bufferedPosition: _player.bufferedPosition,
        speed: _player.speed,
        queueIndex: _snapshot.currentIndex >= 0 ? _snapshot.currentIndex : null,
      ),
    );
  }

  Future<void> playTracks(
    List<MusicTrack> tracks, {
    int startIndex = 0,
    String? queueContextId,
  }) async {
    if (tracks.isEmpty) return;
    final idx = startIndex.clamp(0, tracks.length - 1);
    final newQueue = List<MusicTrack>.from(tracks);
    _emit(
      _snapshot.copyWith(
        queue: newQueue,
        currentIndex: idx,
        queueContextId: queueContextId,
        clearQueueContext: queueContextId == null,
      ),
    );
    db.savePlayQueue(newQueue, currentIndex: idx);
    await _loadAndPlayIndex(idx);
  }

  void appendTracksToQueue(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (tracks.isEmpty) return;
    if (expectedContextId != null && _snapshot.queueContextId != expectedContextId) return;
    final existingIds = _snapshot.queue.map((t) => t.id).toSet();
    final fresh = tracks.where((t) => !existingIds.contains(t.id)).toList();
    if (fresh.isEmpty) return;
    final nextQueue = [..._snapshot.queue, ...fresh];
    _emit(_snapshot.copyWith(queue: nextQueue));
    db.savePlayQueue(nextQueue, currentIndex: _snapshot.currentIndex < 0 ? 0 : _snapshot.currentIndex);
    if (_snapshot.currentIndex >= 0) {
      resolver.prefetchUpcoming(nextQueue, _snapshot.currentIndex);
    }
  }

  void replaceUpcomingQueue(List<MusicTrack> freshTracks, {String? expectedContextId}) {
    if (freshTracks.isEmpty) return;
    if (expectedContextId != null && _snapshot.queueContextId != expectedContextId) return;
    final curIdx = _snapshot.currentIndex;
    final prefix = (curIdx >= 0 && curIdx < _snapshot.queue.length)
        ? _snapshot.queue.sublist(0, curIdx + 1)
        : <MusicTrack>[];
    final prefixIds = prefix.map((t) => t.id).toSet();
    final deduped = freshTracks.where((t) => !prefixIds.contains(t.id)).toList();
    final nextQueue = [...prefix, ...deduped];
    _emit(_snapshot.copyWith(queue: nextQueue));
    db.savePlayQueue(nextQueue, currentIndex: curIdx < 0 ? 0 : curIdx);
    if (curIdx >= 0) {
      resolver.prefetchUpcoming(nextQueue, curIdx);
    }
  }

  Future<void> playSingleTrack(MusicTrack track) async {
    final existingIdx = _snapshot.queue.indexWhere((t) => t.id == track.id);
    if (existingIdx >= 0) {
      _emit(_snapshot.copyWith(clearQueueContext: true));
      await _loadAndPlayIndex(existingIdx);
      return;
    }
    final nextQueue = List<MusicTrack>.from(_snapshot.queue);
    final insertAt = (_snapshot.currentIndex + 1).clamp(0, nextQueue.length);
    nextQueue.insert(insertAt, track);
    _emit(
      _snapshot.copyWith(
        queue: nextQueue,
        currentIndex: insertAt,
        clearQueueContext: true,
      ),
    );
    db.savePlayQueue(nextQueue, currentIndex: insertAt);
    await _loadAndPlayIndex(insertAt);
  }

  void addToQueueNext(MusicTrack track) {
    final nextQueue = List<MusicTrack>.from(_snapshot.queue)
      ..removeWhere((t) => t.id == track.id);
    final insertAt = (_snapshot.currentIndex + 1).clamp(0, nextQueue.length);
    nextQueue.insert(insertAt, track);
    final nextIndex = _snapshot.currentIndex < 0 ? 0 : _snapshot.currentIndex;
    _emit(_snapshot.copyWith(queue: nextQueue, currentIndex: nextIndex));
    db.savePlayQueue(nextQueue, currentIndex: nextIndex);
  }

  void removeFromQueue(int index) {
    if (index < 0 || index >= _snapshot.queue.length) return;
    final nextQueue = List<MusicTrack>.from(_snapshot.queue)..removeAt(index);
    var nextIdx = _snapshot.currentIndex;
    if (nextQueue.isEmpty) {
      nextIdx = -1;
      unawaited(stop());
    } else if (index < nextIdx) {
      nextIdx -= 1;
    } else if (index == nextIdx) {
      nextIdx = nextIdx.clamp(0, nextQueue.length - 1);
      unawaited(_loadAndPlayIndex(nextIdx));
    }
    _emit(_snapshot.copyWith(queue: nextQueue, currentIndex: nextIdx));
    db.savePlayQueue(nextQueue, currentIndex: nextIdx < 0 ? 0 : nextIdx);
  }

  void reorderQueue(int oldIndex, int newIndex) {
    if (oldIndex < newIndex) newIndex -= 1;
    final nextQueue = List<MusicTrack>.from(_snapshot.queue);
    final moved = nextQueue.removeAt(oldIndex);
    nextQueue.insert(newIndex, moved);
    final curTrackId = _snapshot.currentTrack?.id;
    final nextIdx =
        curTrackId != null ? nextQueue.indexWhere((t) => t.id == curTrackId) : _snapshot.currentIndex;
    _emit(_snapshot.copyWith(queue: nextQueue, currentIndex: nextIdx));
    db.savePlayQueue(nextQueue, currentIndex: nextIdx < 0 ? 0 : nextIdx);
  }

  void clearQueue() {
    unawaited(stop());
    _emit(
      _snapshot.copyWith(
        queue: const [],
        currentIndex: -1,
        position: Duration.zero,
        duration: Duration.zero,
        clearLyric: true,
        resolveStatus: const PlaybackResolveStatus(),
      ),
    );
    db.savePlayQueue(const [], currentIndex: 0);
  }

  void cycleLoopMode() {
    final next = switch (_snapshot.loopMode) {
      PlaybackLoopMode.listLoop => PlaybackLoopMode.singleLoop,
      PlaybackLoopMode.singleLoop => PlaybackLoopMode.shuffle,
      PlaybackLoopMode.shuffle => PlaybackLoopMode.listLoop,
    };
    db.setSetting('loop_mode', next.name);
    _emit(_snapshot.copyWith(loopMode: next));
  }

  Future<void> _loadAndPlayIndex(int index, {bool isAutoSkip = false}) async {
    if (index < 0 || index >= _snapshot.queue.length) return;
    if (!isAutoSkip) {
      _consecutiveLoadErrors = 0;
    }
    _activeResolveCancel?.cancel('track switched');
    final cancelToken = CancelToken();
    _activeResolveCancel = cancelToken;

    final track = _snapshot.queue[index];
    db.addTrackToPlaylist('last_played', track, prepend: true);
    db.setSetting('queue_current_index', index.toString());

    _emit(
      _snapshot.copyWith(
        currentIndex: index,
        position: Duration.zero,
        bufferedPosition: Duration.zero,
        duration: Duration.zero,
        clearLyric: true,
        resolveStatus: PlaybackResolveStatus(
          stage: 'resolving',
          quality: resolver.preferredQuality,
        ),
      ),
    );

    mediaItem.add(
      MediaItem(
        id: track.id,
        title: track.name,
        artist: track.singer,
        album: track.albumName,
        artUri: track.picUrl != null && track.picUrl!.startsWith('http')
            ? Uri.tryParse(track.picUrl!)
            : null,
      ),
    );

    // Fetch lyric & missing cover art concurrently without blocking audio start
    unawaited(_loadMetadataAsync(track, index));
    // Eagerly prefetch N+1..N+3 after a brief stagger so failover & next-track are instant
    final snapshotQueue = List<MusicTrack>.from(_snapshot.queue);
    unawaited(
      Future<void>.delayed(const Duration(milliseconds: 350), () {
        if (!cancelToken.isCancelled && _snapshot.currentIndex == index) {
          resolver.prefetchUpcoming(snapshotQueue, index);
        }
      }),
    );

    try {
      final resolved = await resolver.resolveForPlayback(
        track,
        cancelToken: cancelToken,
      );
      if (cancelToken.isCancelled) return;

      _emit(
        _snapshot.copyWith(
          resolveStatus: PlaybackResolveStatus(
            stage: 'buffering',
            sourceName: resolved.sourceName,
            quality: resolved.quality,
            fromCache: resolved.fromCache,
          ),
        ),
      );

      final AudioSource source = resolved.localFile != null
          ? AudioSource.file(resolved.localFile!.path)
          : AudioSource.uri(resolved.uri);

      await _player.setAudioSource(source);
      if (cancelToken.isCancelled) return;

      _consecutiveLoadErrors = 0;
      _emit(
        _snapshot.copyWith(
          resolveStatus: PlaybackResolveStatus(
            stage: 'ready',
            sourceName: resolved.sourceName,
            quality: resolved.quality,
            fromCache: resolved.fromCache,
          ),
        ),
      );

      await _player.play();
      resolver.prefetchUpcoming(_snapshot.queue, index);
    } catch (e) {
      if (cancelToken.isCancelled) return;
      _consecutiveLoadErrors += 1;
      _emit(
        _snapshot.copyWith(
          resolveStatus: PlaybackResolveStatus(
            stage: 'error',
            error: e.toString(),
          ),
        ),
      );
      // In Roam mode (or multi-track queue), auto-skip unplayable tracks up to 4 times
      if (_snapshot.isRoamActive &&
          _snapshot.queue.length > 1 &&
          _consecutiveLoadErrors < 4) {
        final nextIdx = (index + 1) % _snapshot.queue.length;
        if (nextIdx != index) {
          unawaited(
            Future<void>.delayed(const Duration(milliseconds: 250), () {
              if (!cancelToken.isCancelled && _snapshot.currentIndex == index) {
                unawaited(_loadAndPlayIndex(nextIdx, isAutoSkip: true));
              }
            }),
          );
        }
      }
    }
  }

  Future<void> _loadMetadataAsync(MusicTrack track, int expectedIndex) async {
    final lyric = await resolver.resolveLyric(track);
    if (_snapshot.currentIndex == expectedIndex && lyric != null) {
      _emit(_snapshot.copyWith(lyric: lyric));
    }
    if (track.picUrl == null || !track.picUrl!.startsWith('http')) {
      final pic = await resolver.resolveCoverUrl(track);
      if (pic != null && _snapshot.currentIndex == expectedIndex) {
        final updatedQueue = List<MusicTrack>.from(_snapshot.queue);
        updatedQueue[expectedIndex] = track.copyWith(picUrl: pic);
        _emit(_snapshot.copyWith(queue: updatedQueue));
        final cur = mediaItem.value;
        if (cur != null && cur.id == track.id) {
          mediaItem.add(cur.copyWith(artUri: Uri.tryParse(pic)));
        }
      }
    }
  }

  Future<void> _handleTrackCompleted() async {
    if (_snapshot.queue.isEmpty) return;
    if (_snapshot.loopMode == PlaybackLoopMode.singleLoop) {
      await seek(Duration.zero);
      await play();
      return;
    }
    await skipToNext();
  }

  @override
  Future<void> play() async {
    if (_player.processingState == ProcessingState.idle && _snapshot.currentIndex >= 0) {
      await _loadAndPlayIndex(_snapshot.currentIndex);
      return;
    }
    await _player.play();
  }

  @override
  Future<void> pause() async {
    db.setSetting('queue_position_ms', _player.position.inMilliseconds.toString());
    await _player.pause();
  }

  @override
  Future<void> seek(Duration position) async {
    await _player.seek(position);
  }

  @override
  Future<void> skipToNext() async {
    if (_snapshot.queue.isEmpty) return;
    final len = _snapshot.queue.length;
    final nextIdx = _snapshot.loopMode == PlaybackLoopMode.shuffle && len > 1
        ? _rng.nextInt(len)
        : (_snapshot.currentIndex + 1) % len;
    await _loadAndPlayIndex(nextIdx);
  }

  @override
  Future<void> skipToPrevious() async {
    if (_snapshot.queue.isEmpty) return;
    final len = _snapshot.queue.length;
    final prevIdx = (_snapshot.currentIndex - 1 + len) % len;
    await _loadAndPlayIndex(prevIdx);
  }

  @override
  Future<void> stop() async {
    _activeResolveCancel?.cancel('stopped');
    await _player.stop();
    await super.stop();
  }

  Future<void> disposeHandler() async {
    _activeResolveCancel?.cancel('disposed');
    await _player.dispose();
    await _stateController.close();
  }
}
