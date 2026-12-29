import 'dart:async';
import 'dart:math';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:just_audio/just_audio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'background_keepalive.dart';
import 'jamesdsp_player_bridge.dart';
import 'sound_effect_controller.dart';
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
      player: audioPlayer,
      pauseKeepAliveDuration: pauseKeepAliveDuration,
      keepAlive: keepAlive ?? BackgroundKeepAliveService.instance,
    );
  }

  AnyListenAudioHandler._({
    required this.db,
    required this.resolver,
    required this.soundEffects,
    required AudioPlayer player,
    required this.pauseKeepAliveDuration,
    required BackgroundKeepAliveService keepAlive,
  })  : _player = player,
        _keepAlive = keepAlive {
    _init();
  }

  final MobileDatabase db;
  final TrackResolver resolver;
  final SoundEffectController soundEffects;
  final AudioPlayer _player;
  final BackgroundKeepAliveService _keepAlive;
  final Duration pauseKeepAliveDuration;
  final JamesDspPlayerBridge _jdspBridge = JamesDspPlayerBridge();
  final Completer<void> _engineReady = Completer<void>();
  bool _useJamesDsp = false;
  String _jdspLastState = 'idle';
  bool _jdspCompletedHandled = false;
  bool _isSwitchingTrack = false;
  Timer? _pauseKeepAliveTimer;
  String? _pendingResumeTrackId;
  Duration _pendingResumePosition = Duration.zero;

  final StreamController<PlayerSnapshot> _stateController =
      StreamController<PlayerSnapshot>.broadcast();
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  CancelToken? _activeResolveCancel;
  bool _resumeAfterTransientInterruption = false;
  int _consecutiveLoadErrors = 0;
  final Random _rng = Random();
  final List<StreamSubscription<dynamic>> _subs = [];
  bool _disposed = false;

  PlayerSnapshot get snapshot => _snapshot;
  Stream<PlayerSnapshot> get snapshotStream => _stateController.stream;
  bool get hasActivePauseKeepAliveTimer => _pauseKeepAliveTimer?.isActive == true;

  @visibleForTesting
  void armPauseKeepAliveTimerForTest() => _armPauseKeepAliveTimer();

  @visibleForTesting
  void cancelPauseKeepAliveTimerForTest() => _cancelPauseKeepAliveTimer();

  @visibleForTesting
  void setPendingResumeForTest(String trackId, Duration position) {
    _pendingResumeTrackId = trackId;
    _pendingResumePosition = position;
  }

  @visibleForTesting
  Duration get pendingResumePositionForTest => _pendingResumePosition;

  void _clearPendingResume() {
    _pendingResumeTrackId = null;
    _pendingResumePosition = Duration.zero;
  }

  static AudioProcessingState mapProcessingStateForService(
    String state, {
    required bool isSwitchingTrack,
  }) {
    return switch (state) {
      'idle' => isSwitchingTrack ? AudioProcessingState.loading : AudioProcessingState.idle,
      'loading' => AudioProcessingState.loading,
      'buffering' => AudioProcessingState.buffering,
      'ready' => AudioProcessingState.ready,
      'completed' => AudioProcessingState.completed,
      _ => isSwitchingTrack ? AudioProcessingState.loading : AudioProcessingState.idle,
    };
  }

  void _armPauseKeepAliveTimer() {
    _pauseKeepAliveTimer?.cancel();
    if (_disposed || pauseKeepAliveDuration <= Duration.zero) return;
    _pauseKeepAliveTimer = Timer(pauseKeepAliveDuration, () {
      unawaited(_onPauseKeepAliveExpired());
    });
  }

  void _cancelPauseKeepAliveTimer() {
    _pauseKeepAliveTimer?.cancel();
    _pauseKeepAliveTimer = null;
  }

  Future<void> _onPauseKeepAliveExpired() async {
    _pauseKeepAliveTimer = null;
    if (_disposed || _isSwitchingTrack || _isPlayerPlaying) return;
    final currentTrack = _snapshot.currentTrack;
    if (currentTrack != null && _snapshot.position > Duration.zero) {
      _pendingResumeTrackId = currentTrack.id;
      _pendingResumePosition = _snapshot.position;
      db.setSetting('queue_position_ms', _snapshot.position.inMilliseconds.toString());
    }
    CrashDiagnosticsService.instance.recordBreadcrumb(
      'player',
      'pause keep-alive expired (${pauseKeepAliveDuration.inMinutes}m); releasing FGS',
    );
    try {
      if (_useJamesDsp) {
        await _jdspBridge.stop();
      } else {
        await _player.stop();
      }
    } catch (_) {}
    _jdspLastState = 'idle';
    _emit(_snapshot.copyWith(isPlaying: false));
    playbackState.add(
      playbackState.value.copyWith(
        playing: false,
        processingState: AudioProcessingState.idle,
      ),
    );
    try {
      await super.stop();
    } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  void _emit(PlayerSnapshot next) {
    _snapshot = next;
    if (!_stateController.isClosed) {
      _stateController.add(next);
    }
  }

  Future<void> _init() async {
    // 0. Prefer native Android Media3 ExoPlayer + libjamesdsp JNI AudioProcessor;
    //    automatically fall back to just_audio + AndroidEqualizer (Scheme A) if unavailable.
    final jdspOk = await _jdspBridge.init();
    _useJamesDsp = jdspOk;
    if (_useJamesDsp) {
      soundEffects.attachJamesDspBridge(_jdspBridge);
    } else {
      soundEffects.attachFallbackPlayer(_player);
    }
    if (!_engineReady.isCompleted) {
      _engineReady.complete();
    }

    // 1. Restore saved queue and loop mode from SQLite
    final savedQueue = db.getPlayQueue();
    final savedIndex = int.tryParse(db.getSetting('queue_current_index') ?? '') ?? 0;
    final savedLoop = db.getSetting('loop_mode') ?? 'listLoop';
    final loopMode = PlaybackLoopMode.values.firstWhere(
      (m) => m.name == savedLoop,
      orElse: () => PlaybackLoopMode.listLoop,
    );
    final safeIdx = savedQueue.isEmpty ? -1 : savedIndex.clamp(0, savedQueue.length - 1);
    _emit(
      _snapshot.copyWith(
        queue: savedQueue,
        currentIndex: safeIdx,
        loopMode: loopMode,
      ),
    );
    if (savedQueue.isNotEmpty && safeIdx >= 0) {
      // Only warm the restored current track's metadata + audio head at low priority so
      // an idle old queue never hijacks priority-0 prefetch slots from Home Discover playlists!
      // Full 15-track queue prefetch kicks in immediately if the user resumes playback.
      unawaited(_loadMetadataAsync(savedQueue[safeIdx], safeIdx));
      resolver.claimPagePrefetch('restored_head', [savedQueue[safeIdx]], limit: 1);
    }

    // 2. Configure OS AudioSession (audio focus, ducking, headphone unplug pause)
    try {
      final session = await AudioSession.instance;
      await session.configure(const AudioSessionConfiguration.music());
      _subs.add(
        session.interruptionEventStream.listen((event) {
          if (_disposed) return;
          if (event.begin) {
            switch (event.type) {
              case AudioInterruptionType.duck:
                _setPlayerVolume(0.35);
                break;
              case AudioInterruptionType.pause:
              case AudioInterruptionType.unknown:
                _resumeAfterTransientInterruption = _isPlayerPlaying;
                pause();
                break;
            }
          } else {
            switch (event.type) {
              case AudioInterruptionType.duck:
                _setPlayerVolume(1.0);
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
        }),
      );
      _subs.add(
        session.becomingNoisyEventStream.listen((_) {
          if (!_disposed) pause();
        }),
      );
    } catch (_) {
      // Safe fallback in unit tests without platform audio session plugin
    }

    // 3. Mirror active playback engine streams into OS MediaSession & app snapshot
    if (_useJamesDsp) {
      _subs.add(_jdspBridge.eventStream.listen(_handleJamesDspEvent));
    } else {
      _subs.add(_player.playbackEventStream.listen(_broadcastPlaybackState));
      _subs.add(
        _player.playingStream.listen((playing) {
          _emit(_snapshot.copyWith(isPlaying: playing));
        }),
      );
      _subs.add(
        _player.positionStream.listen((pos) {
          _emit(_snapshot.copyWith(position: pos));
        }),
      );
      _subs.add(
        _player.bufferedPositionStream.listen((buf) {
          _emit(_snapshot.copyWith(bufferedPosition: buf));
        }),
      );
      _subs.add(
        _player.durationStream.listen((dur) {
          if (dur != null) {
            _emit(_snapshot.copyWith(duration: dur));
            final cur = mediaItem.value;
            if (cur != null) {
              mediaItem.add(cur.copyWith(duration: dur));
            }
          }
        }),
      );
      _subs.add(
        _player.processingStateStream.listen((state) {
          if (state == ProcessingState.completed) {
            unawaited(_handleTrackCompleted());
          }
        }),
      );
    }
  }

  bool get _isPlayerPlaying =>
      _useJamesDsp ? _jdspBridge.lastEvent.playing : _player.playing;

  void _setPlayerVolume(double vol) {
    if (_useJamesDsp) {
      unawaited(_jdspBridge.setVolume(vol));
    } else {
      unawaited(_player.setVolume(vol));
    }
  }

  void _handleJamesDspEvent(JamesDspPlaybackEvent evt) {
    _jdspLastState = evt.processingState;
    if (evt.processingState != 'completed') {
      _jdspCompletedHandled = false;
    }

    final prevDur = _snapshot.duration;
    _emit(
      _snapshot.copyWith(
        isPlaying: evt.playing,
        position: evt.position,
        bufferedPosition: evt.bufferedPosition,
        duration: evt.duration > Duration.zero ? evt.duration : prevDur,
      ),
    );
    if (evt.duration > Duration.zero && evt.duration != prevDur) {
      final cur = mediaItem.value;
      if (cur != null) {
        mediaItem.add(cur.copyWith(duration: evt.duration));
      }
    }

    final hasError = evt.error != null && evt.error!.isNotEmpty;
    final failedIdx = _snapshot.currentIndex;
    final willAutoSkip = hasError &&
        failedIdx >= 0 &&
        _snapshot.queue.length > 1 &&
        (_consecutiveLoadErrors + 1) < 4 &&
        ((failedIdx + 1) % _snapshot.queue.length) != failedIdx;
    if (willAutoSkip) {
      _isSwitchingTrack = true;
    }

    if (evt.playing) {
      _cancelPauseKeepAliveTimer();
    } else if (!_isSwitchingTrack &&
        evt.processingState == 'ready' &&
        !hasActivePauseKeepAliveTimer) {
      _armPauseKeepAliveTimer();
    }

    playbackState.add(
      playbackState.value.copyWith(
        controls: [
          MediaControl.skipToPrevious,
          if (evt.playing) MediaControl.pause else MediaControl.play,
          MediaControl.skipToNext,
        ],
        systemActions: const {
          MediaAction.seek,
          MediaAction.seekForward,
          MediaAction.seekBackward,
        },
        androidCompactActionIndices: const [0, 1, 2],
        processingState: mapProcessingStateForService(
          evt.processingState,
          isSwitchingTrack: _isSwitchingTrack,
        ),
        playing: evt.playing,
        updatePosition: evt.position,
        bufferedPosition: evt.bufferedPosition,
        speed: soundEffects.state.speed,
      ),
    );

    if (hasError) {
      CrashDiagnosticsService.instance.recordBreadcrumb(
        'player',
        'jdsp error: ${evt.error}',
      );
      _consecutiveLoadErrors += 1;
      _emit(
        _snapshot.copyWith(
          isPlaying: false,
          resolveStatus: PlaybackResolveStatus(
            stage: 'error',
            error: evt.error,
          ),
        ),
      );
      if (willAutoSkip) {
        final nextIdx = (failedIdx + 1) % _snapshot.queue.length;
        unawaited(
          Future<void>.delayed(const Duration(milliseconds: 200), () {
            if (!_disposed && _snapshot.currentIndex == failedIdx) {
              unawaited(_loadAndPlayIndex(nextIdx, isAutoSkip: true));
            } else {
              _isSwitchingTrack = false;
            }
          }),
        );
      }
      return;
    }

    if (evt.processingState == 'completed' && !_jdspCompletedHandled) {
      _jdspCompletedHandled = true;
      unawaited(_handleTrackCompleted());
    }
  }

  void _broadcastPlaybackState(PlaybackEvent event) {
    final playing = _player.playing;
    final stateName = switch (_player.processingState) {
      ProcessingState.idle => 'idle',
      ProcessingState.loading => 'loading',
      ProcessingState.buffering => 'buffering',
      ProcessingState.ready => 'ready',
      ProcessingState.completed => 'completed',
    };
    if (playing) {
      _cancelPauseKeepAliveTimer();
    } else if (!_isSwitchingTrack &&
        _player.processingState == ProcessingState.ready &&
        !hasActivePauseKeepAliveTimer) {
      _armPauseKeepAliveTimer();
    }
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
        processingState: mapProcessingStateForService(
          stateName,
          isSwitchingTrack: _isSwitchingTrack,
        ),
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
    bool skipKnownUnplayable = false,
  }) async {
    if (tracks.isEmpty) return;
    var idx = startIndex.clamp(0, tracks.length - 1);
    if (skipKnownUnplayable && tracks.length > 1) {
      for (var step = 0; step < 5 && step < tracks.length; step++) {
        final candidate = (idx + step) % tracks.length;
        if (!resolver.isRecentlyUnplayable(tracks[candidate].id)) {
          idx = candidate;
          break;
        }
      }
    }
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
    await _loadAndPlayIndex(idx, allowNegativeCache: skipKnownUnplayable);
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
    var shouldReloadCurrent = false;
    if (nextQueue.isEmpty) {
      nextIdx = -1;
      unawaited(stop());
    } else if (index < nextIdx) {
      nextIdx -= 1;
    } else if (index == nextIdx) {
      nextIdx = nextIdx.clamp(0, nextQueue.length - 1);
      shouldReloadCurrent = true;
    }
    _emit(_snapshot.copyWith(queue: nextQueue, currentIndex: nextIdx));
    db.savePlayQueue(nextQueue, currentIndex: nextIdx < 0 ? 0 : nextIdx);
    if (shouldReloadCurrent) {
      unawaited(_loadAndPlayIndex(nextIdx));
    }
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

  Future<void> _loadAndPlayIndex(
    int index, {
    bool isAutoSkip = false,
    bool allowNegativeCache = false,
    Duration? resumePosition,
  }) async {
    if (index < 0 || index >= _snapshot.queue.length) return;
    _cancelPauseKeepAliveTimer();
    _clearPendingResume();
    if (!isAutoSkip) {
      unawaited(_keepAlive.promptNotificationOnceIfNeeded(db));
      _consecutiveLoadErrors = 0;
    }
    _activeResolveCancel?.cancel('track switched');
    final cancelToken = CancelToken();
    _activeResolveCancel = cancelToken;
    _isSwitchingTrack = true;
    var scheduledAutoSkip = false;

    final track = _snapshot.queue[index];
    final resumePos = (resumePosition != null && resumePosition > Duration.zero)
        ? resumePosition
        : null;
    CrashDiagnosticsService.instance.recordBreadcrumb(
      'player',
      'play id=${track.id} src=${track.source} q=${resolver.preferredQuality}',
    );
    db.addTrackToPlaylist('last_played', track, prepend: true);
    db.setSetting('queue_current_index', index.toString());

    // Pause previous track immediately when switching to a track that requires network
    // resolution, so the old song's audio never bleeds while the new song is resolving.
    if (_isPlayerPlaying && !resolver.hasInstantCache(track)) {
      if (_useJamesDsp) {
        unawaited(_jdspBridge.pause());
      } else {
        unawaited(_player.pause());
      }
    }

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
    // Immediately schedule desktop-grade 15-track queue prefetch + bundled cover/lyric/comment assets
    resolver.prefetchUpcoming(List<MusicTrack>.from(_snapshot.queue), index);

    try {
      final resolved = await resolver.resolveForPlayback(
        track,
        cancelToken: cancelToken,
        allowNegativeCache: isAutoSkip || allowNegativeCache,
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

      await _engineReady.future;
      if (cancelToken.isCancelled) return;

      if (_useJamesDsp) {
        _jdspCompletedHandled = false;
        if (resolved.localFile != null) {
          await _jdspBridge.setSource(resolved.localFile!.path, isFile: true);
        } else {
          await _jdspBridge.setSource(resolved.uri.toString(), isFile: false);
        }
        if (resumePos != null) {
          await _jdspBridge.seek(resumePos);
          _pendingResumeTrackId = null;
          _pendingResumePosition = Duration.zero;
        }
      } else {
        final AudioSource source = resolved.localFile != null
            ? AudioSource.file(resolved.localFile!.path)
            : AudioSource.uri(resolved.uri);
        await _player.setAudioSource(source, initialPosition: resumePos);
        if (resumePos != null) {
          _pendingResumeTrackId = null;
          _pendingResumePosition = Duration.zero;
        }
      }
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

      if (_useJamesDsp) {
        await _jdspBridge.play();
      } else {
        await _player.play();
      }
      resolver.prefetchUpcoming(_snapshot.queue, index);
    } catch (e) {
      if (cancelToken.isCancelled) return;
      CrashDiagnosticsService.instance.recordBreadcrumb(
        'player',
        'resolve error id=${track.id}: $e',
      );
      _consecutiveLoadErrors += 1;
      _emit(
        _snapshot.copyWith(
          resolveStatus: PlaybackResolveStatus(
            stage: 'error',
            error: e.toString(),
          ),
        ),
      );
      // Auto-skip unplayable tracks in multi-track queues (playlists, charts, Roam)
      // up to 4 consecutive errors so "播放全部" never dead-stops on one copyright-blocked track.
      if (_snapshot.queue.length > 1 && _consecutiveLoadErrors < 4) {
        final nextIdx = (index + 1) % _snapshot.queue.length;
        if (nextIdx != index) {
          scheduledAutoSkip = true;
          unawaited(
            Future<void>.delayed(const Duration(milliseconds: 150), () {
              if (!cancelToken.isCancelled && _snapshot.currentIndex == index) {
                unawaited(_loadAndPlayIndex(nextIdx, isAutoSkip: true));
              } else if (_activeResolveCancel == cancelToken) {
                _isSwitchingTrack = false;
              }
            }),
          );
        }
      }
    } finally {
      if (!scheduledAutoSkip && _activeResolveCancel == cancelToken) {
        _isSwitchingTrack = false;
      }
    }
  }

  Future<void> _loadMetadataAsync(MusicTrack track, int expectedIndex) async {
    bool matchesCurrent() =>
        !_disposed &&
        _snapshot.currentIndex == expectedIndex &&
        expectedIndex >= 0 &&
        expectedIndex < _snapshot.queue.length &&
        _snapshot.queue[expectedIndex].id == track.id;

    final lyric = await resolver.resolveLyric(track);
    if (lyric != null && matchesCurrent()) {
      _emit(_snapshot.copyWith(lyric: lyric));
    }
    if (track.picUrl == null || !track.picUrl!.startsWith('http')) {
      final pic = await resolver.resolveCoverUrl(track);
      if (pic != null && matchesCurrent()) {
        final updatedQueue = List<MusicTrack>.from(_snapshot.queue);
        updatedQueue[expectedIndex] = updatedQueue[expectedIndex].copyWith(picUrl: pic);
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
    _cancelPauseKeepAliveTimer();
    unawaited(_keepAlive.promptNotificationOnceIfNeeded(db));
    await _engineReady.future;
    final isIdle = _useJamesDsp
        ? _jdspLastState == 'idle'
        : _player.processingState == ProcessingState.idle;
    if (isIdle && _snapshot.currentIndex >= 0) {
      final cur = _snapshot.currentTrack;
      final resumePos = (cur != null &&
              _pendingResumeTrackId == cur.id &&
              _pendingResumePosition > Duration.zero)
          ? _pendingResumePosition
          : null;
      await _loadAndPlayIndex(_snapshot.currentIndex, resumePosition: resumePos);
      return;
    }
    _clearPendingResume();
    if (_useJamesDsp) {
      await _jdspBridge.play();
    } else {
      await _player.play();
    }
  }

  @override
  Future<void> pause() async {
    _armPauseKeepAliveTimer();
    await _engineReady.future;
    final pos = _useJamesDsp ? _jdspBridge.lastEvent.position : _player.position;
    final posMs = pos.inMilliseconds;
    if (pos > Duration.zero && _snapshot.currentTrack != null) {
      _pendingResumeTrackId = _snapshot.currentTrack!.id;
      _pendingResumePosition = pos;
    }
    db.setSetting('queue_position_ms', posMs.toString());
    if (_useJamesDsp) {
      await _jdspBridge.pause();
    } else {
      await _player.pause();
    }
  }

  @override
  Future<void> seek(Duration position) async {
    if (_pendingResumeTrackId != null) {
      if (position <= Duration.zero) {
        _clearPendingResume();
      } else {
        _pendingResumePosition = position;
      }
    }
    await _engineReady.future;
    if (_useJamesDsp) {
      await _jdspBridge.seek(position);
    } else {
      await _player.seek(position);
    }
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
    _cancelPauseKeepAliveTimer();
    _clearPendingResume();
    _activeResolveCancel?.cancel('stopped');
    try {
      if (_useJamesDsp) {
        await _jdspBridge.stop();
      } else {
        await _player.stop();
      }
    } catch (_) {}
    try {
      await super.stop();
    } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> disposeHandler() async {
    _disposed = true;
    _cancelPauseKeepAliveTimer();
    _activeResolveCancel?.cancel('disposed');
    for (final sub in _subs) {
      await sub.cancel();
    }
    _subs.clear();
    _jdspBridge.dispose();
    await _player.dispose();
    await _stateController.close();
  }
}
