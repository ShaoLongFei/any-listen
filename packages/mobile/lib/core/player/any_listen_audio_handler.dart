import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:just_audio/just_audio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../errors/friendly_error.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'background_keepalive.dart';
import 'jamesdsp_player_bridge.dart';
import 'pause_keep_alive_controller.dart';
import 'playback_engine_adapter.dart';
import 'playback_fsm.dart';
import 'playback_queue_controller.dart';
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
  bool get isRoamActive => queueContextId != null && queueContextId!.startsWith('roam:');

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

/// Thin OS media-service facade delegating lifecycle fencing, queue ordering,
/// pause keep-alive, and playback backend normalization to cohesive controllers.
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
    _init();
  }

  final MobileDatabase db;
  final TrackResolver resolver;
  final SoundEffectController soundEffects;
  final Duration pauseKeepAliveDuration;
  final BackgroundKeepAliveService _keepAlive;
  final MobilePlaybackFsm _fsm = MobilePlaybackFsm();
  final PlaybackQueueController _queueController;
  late final PauseKeepAliveController _keepAliveController;
  final JamesDspEngineAdapter _jdspAdapter = JamesDspEngineAdapter();
  final JustAudioEngineAdapter _fallbackAdapter;
  final Completer<void> _engineReady = Completer<void>();
  final StreamController<PlayerSnapshot> _stateController =
      StreamController<PlayerSnapshot>.broadcast();
  final List<StreamSubscription<dynamic>> _subs = [];

  PlaybackEngineAdapter? _engine;
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  CancelToken? _activeResolveCancel;
  bool _resumeAfterTransientInterruption = false;
  bool _disposed = false;
  String? _lastPbState;
  bool? _lastPbPlaying;
  Duration? _lastPbBuffered;
  Duration _lastPbPosition = Duration.zero;
  String? _lastPbError;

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

  Future<void> _onPauseKeepAliveExpired() async {
    if (_disposed || _fsm.state.isSwitchingTrack || (_engine?.isPlaying ?? false)) return;
    final currentTrack = _queueController.currentTrack;
    if (currentTrack != null && _snapshot.position > Duration.zero) {
      _keepAliveController.recordPendingResume(currentTrack.id, _snapshot.position);
      db.setSetting('queue_position_ms', _snapshot.position.inMilliseconds.toString());
    }
    CrashDiagnosticsService.instance.recordBreadcrumb(
      'player',
      'pause keep-alive expired (${pauseKeepAliveDuration.inMinutes}m); releasing FGS',
    );
    _fsm.markStopped();
    try { await _engine?.stop(); } catch (_) {}
    _emit(_snapshot.copyWith(isPlaying: false));
    _lastPbState = 'idle';
    _lastPbPlaying = false;
    playbackState.add(playbackState.value
        .copyWith(playing: false, processingState: AudioProcessingState.idle));
    try { await super.stop(); } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> _init() async {
    final jdspOk = await _jdspAdapter.init();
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
      await _fallbackAdapter.init();
      _engine = _fallbackAdapter;
      soundEffects.attachFallbackPlayer(_fallbackAdapter.player);
      await _jdspAdapter.dispose();
    }
    if (!_engineReady.isCompleted) _engineReady.complete();

    _queueController.restoreFromDb();
    _syncQueueToSnapshot();
    final cur = _queueController.currentTrack;
    if (cur != null) {
      unawaited(_loadMetadataAsync(cur, _queueController.currentIndex));
      resolver.claimPagePrefetch('restored_head', [cur], limit: 1);
    }

    try {
      final session = await AudioSession.instance;
      await session.configure(const AudioSessionConfiguration.music());
      _subs.add(session.interruptionEventStream.listen((event) {
        if (_disposed) return;
        if (event.begin) {
          if (event.type == AudioInterruptionType.duck) {
            unawaited(_engine?.setVolume(0.35));
          } else {
            _resumeAfterTransientInterruption = _engine?.isPlaying ?? false;
            pause();
          }
        } else if (event.type == AudioInterruptionType.duck) {
          unawaited(_engine?.setVolume(1.0));
        } else if (event.type == AudioInterruptionType.pause && _resumeAfterTransientInterruption) {
          _resumeAfterTransientInterruption = false;
          play();
        } else if (event.type == AudioInterruptionType.unknown) {
          _resumeAfterTransientInterruption = false;
        }
      }));
      _subs.add(session.becomingNoisyEventStream.listen((_) {
        if (!_disposed) pause();
      }));
    } catch (_) {}

    final eng = _engine;
    if (eng != null && !_disposed) _subs.add(eng.eventStream.listen(_onEngineEvent));
  }

  void _onEngineEvent(NormalizedEngineEvent event) {
    if (_disposed || !_fsm.acceptEngineEvent(sourceSeq: event.sourceSeq)) return;
    final hasError = event.errorMessage != null && event.errorMessage!.isNotEmpty;
    final failedIdx = _queueController.currentIndex;
    var willAutoSkip = false;
    var nextIdxOnError = failedIdx;
    if (hasError) {
      if (_fsm.recordLoadErrorAndShouldAutoSkip() &&
          failedIdx >= 0 &&
          _queueController.queue.length > 1) {
        nextIdxOnError = _queueController.resolveNextIndex();
        willAutoSkip = nextIdxOnError != failedIdx;
        if (willAutoSkip) _fsm.markAutoSkipping();
      }
    } else {
      _fsm.onEngineState(
        processingState: event.processingState,
        playing: event.playing,
        sourceSeq: event.sourceSeq,
      );
    }

    final effectivePlaying = hasError ? false : event.playing;
    final prevDur = _snapshot.duration;
    final nextDur = event.duration > Duration.zero ? event.duration : prevDur;
    String? friendlyErr;
    if (hasError) {
      CrashDiagnosticsService.instance.recordBreadcrumb(
        'player',
        'engine error: ${event.errorMessage}',
      );
      friendlyErr = FriendlyError.report(
        event.errorMessage,
        scope: 'player.engine',
        db: db,
        fallback: '音频播放失败，请稍后重试',
      );
    }
    _emit(_snapshot.copyWith(
      isPlaying: effectivePlaying,
      position: event.position,
      bufferedPosition: event.bufferedPosition,
      duration: nextDur,
      resolveStatus: hasError ? PlaybackResolveStatus(stage: 'error', error: friendlyErr) : null,
    ));
    if (event.duration > Duration.zero && event.duration != prevDur) {
      final cur = mediaItem.value;
      if (cur != null) mediaItem.add(cur.copyWith(duration: event.duration));
    }

    if (effectivePlaying) {
      _keepAliveController.cancel();
    } else if (!hasError &&
        !_fsm.state.isSwitchingTrack &&
        event.processingState == 'ready' &&
        !_keepAliveController.isActive) {
      _keepAliveController.arm();
    }

    final isJdsp = _engine is JamesDspEngineAdapter;
    final stateChanged = event.processingState != _lastPbState ||
        effectivePlaying != _lastPbPlaying ||
        event.bufferedPosition != _lastPbBuffered ||
        event.errorMessage != _lastPbError;
    final posJump = (event.position - _lastPbPosition).abs() >= const Duration(seconds: 1);
    if (isJdsp || stateChanged || posJump || hasError) {
      _lastPbState = event.processingState;
      _lastPbPlaying = effectivePlaying;
      _lastPbBuffered = event.bufferedPosition;
      _lastPbPosition = event.position;
      _lastPbError = event.errorMessage;
      final eng = _engine;
      playbackState.add(playbackState.value.copyWith(
        controls: [
          MediaControl.skipToPrevious,
          if (effectivePlaying) MediaControl.pause else MediaControl.play,
          MediaControl.skipToNext,
        ],
        systemActions: const {MediaAction.seek, MediaAction.seekForward, MediaAction.seekBackward},
        androidCompactActionIndices: const [0, 1, 2],
        processingState: mapProcessingStateForService(
          event.processingState,
          isSwitchingTrack: _fsm.state.isSwitchingTrack,
        ),
        playing: effectivePlaying,
        updatePosition: event.position,
        bufferedPosition: event.bufferedPosition,
        speed: eng is JustAudioEngineAdapter ? eng.player.speed : soundEffects.state.speed,
        queueIndex: failedIdx >= 0 ? failedIdx : null,
      ));
    }

    if (hasError) {
      if (willAutoSkip) {
        _scheduleAutoSkip(
          failedIdx: failedIdx,
          nextIdx: nextIdxOnError,
          generation: _fsm.state.switchGeneration,
          delay: const Duration(milliseconds: 200),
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
    final idx = _queueController.playTracks(tracks,
        startIndex: startIndex,
        queueContextId: queueContextId,
        skipKnownUnplayable: skipKnownUnplayable,
        isUnplayable: resolver.isRecentlyUnplayable);
    if (idx < 0) return;
    _syncQueueToSnapshot(clearQueueContext: queueContextId == null);
    await _loadAndPlayIndex(idx, allowNegativeCache: skipKnownUnplayable);
  }

  void appendTracksToQueue(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (!_queueController.appendTracks(tracks, expectedContextId: expectedContextId)) return;
    _syncQueueToSnapshot();
    if (_queueController.currentIndex >= 0) {
      resolver.prefetchUpcoming(_queueController.queue, _queueController.currentIndex);
    }
  }

  void replaceUpcomingQueue(List<MusicTrack> freshTracks, {String? expectedContextId}) {
    if (!_queueController.replaceUpcoming(freshTracks, expectedContextId: expectedContextId)) return;
    _syncQueueToSnapshot();
    if (_queueController.currentIndex >= 0) {
      resolver.prefetchUpcoming(_queueController.queue, _queueController.currentIndex);
    }
  }

  Future<void> playSingleTrack(MusicTrack track) async {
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
    if (targetIdx >= 0) await _loadAndPlayIndex(targetIdx);
  }

  void addToQueueNext(MusicTrack track) {
    _queueController.addToQueueNext(track);
    _syncQueueToSnapshot();
  }

  void removeFromQueue(int index) {
    final res = _queueController.removeAt(index);
    if (!res.changed) return;
    if (res.becameEmpty) unawaited(stop());
    _syncQueueToSnapshot();
    if (res.shouldReloadCurrent) unawaited(_loadAndPlayIndex(res.currentIndex));
  }

  void reorderQueue(int oldIndex, int newIndex) {
    _queueController.reorder(oldIndex, newIndex);
    _syncQueueToSnapshot();
  }

  void clearQueue() {
    unawaited(stop());
    _queueController.clear();
    _emit(_snapshot.copyWith(
      queue: const [],
      currentIndex: -1,
      clearQueueContext: true,
      position: Duration.zero,
      duration: Duration.zero,
      clearLyric: true,
      resolveStatus: const PlaybackResolveStatus(),
    ));
  }

  void cycleLoopMode() {
    _queueController.cycleLoopMode();
    _emit(_snapshot.copyWith(loopMode: _queueController.loopMode));
  }

  void _scheduleAutoSkip({
    required int failedIdx,
    required int nextIdx,
    required int generation,
    required Duration delay,
    CancelToken? cancelToken,
  }) {
    unawaited(Future<void>.delayed(delay, () {
      final alive = !_disposed && (cancelToken == null || !cancelToken.isCancelled);
      if (alive &&
          _queueController.currentIndex == failedIdx &&
          _fsm.state.switchGeneration == generation) {
        unawaited(_loadAndPlayIndex(nextIdx, isAutoSkip: true));
      } else {
        _fsm.finishTrackSwitch(generation, scheduledAutoSkip: false);
      }
    }));
  }

  Future<void> _loadAndPlayIndex(int index,
      {bool isAutoSkip = false, bool allowNegativeCache = false, Duration? resumePosition}) async {
    final queue = _queueController.queue;
    if (index < 0 || index >= queue.length) return;
    _keepAliveController.cancel();
    _keepAliveController.clearPendingResume();
    _activeResolveCancel?.cancel('track switched');
    final cancelToken = CancelToken();
    _activeResolveCancel = cancelToken;

    final gen = _fsm.beginTrackSwitch(resetErrors: !isAutoSkip);
    _queueController.setCurrentIndex(index);
    var scheduledAutoSkip = false;
    final track = queue[index];
    final resumePos = (resumePosition != null && resumePosition > Duration.zero) ? resumePosition : null;
    CrashDiagnosticsService.instance.recordBreadcrumb(
        'player', 'play id=${track.id} src=${track.source} q=${resolver.preferredQuality}');
    db.addTrackToPlaylist('last_played', track, prepend: true);
    if ((_engine?.isPlaying ?? false) && !resolver.hasInstantCache(track)) {
      unawaited(_engine?.pause());
    }

    _lastPbState = null;
    _emit(_snapshot.copyWith(
      currentIndex: index,
      position: Duration.zero,
      bufferedPosition: Duration.zero,
      duration: Duration.zero,
      clearLyric: true,
      resolveStatus: PlaybackResolveStatus(stage: 'resolving_primary', quality: resolver.preferredQuality),
    ));
    mediaItem.add(MediaItem(
      id: track.id,
      title: track.name,
      artist: track.singer,
      album: track.albumName,
      artUri: track.picUrl != null && track.picUrl!.startsWith('http') ? Uri.tryParse(track.picUrl!) : null,
    ));
    unawaited(_loadMetadataAsync(track, index));
    resolver.prefetchUpcoming(List<MusicTrack>.from(queue), index);

    try {
      final resolved = await resolver.resolveForPlayback(
        track,
        cancelToken: cancelToken,
        allowNegativeCache: isAutoSkip || allowNegativeCache,
        onStage: (stage) {
          if (cancelToken.isCancelled || _queueController.currentIndex != index) return;
          _emit(_snapshot.copyWith(
              resolveStatus: PlaybackResolveStatus(stage: stage, quality: resolver.preferredQuality)));
        },
      );
      if (cancelToken.isCancelled) return;
      _emit(_snapshot.copyWith(resolveStatus: PlaybackResolveStatus(
        stage: 'buffering', sourceName: resolved.sourceName, quality: resolved.quality, fromCache: resolved.fromCache,
      )));
      await _engineReady.future;
      if (cancelToken.isCancelled || _disposed) return;
      final eng = _engine;
      if (eng == null) return;
      final seq = _fsm.nextSourceSeq();
      _fsm.markLoadingSource(generation: gen, sourceSeq: seq);
      await eng.setSource(
        url: resolved.localFile?.path ?? resolved.uri.toString(),
        sourceSeq: seq,
        initialPosition: resumePos,
      );
      if (cancelToken.isCancelled) return;
      _emit(_snapshot.copyWith(resolveStatus: PlaybackResolveStatus(
        stage: 'ready', sourceName: resolved.sourceName, quality: resolved.quality, fromCache: resolved.fromCache,
      )));
      await eng.play();
      resolver.prefetchUpcoming(_queueController.queue, index);
    } catch (e) {
      if (cancelToken.isCancelled) return;
      CrashDiagnosticsService.instance.recordBreadcrumb('player', 'resolve error id=${track.id}: $e');
      final isTimeout = e is TimeoutException || e.toString().toLowerCase().contains('timeout');
      final friendlyErr = isTimeout
          ? (_queueController.queue.length > 1 ? '解析超时，即将切换下一首...' : '解析超时')
          : FriendlyError.report(e, scope: 'player.resolve', db: db, fallback: '歌曲加载失败，请稍后重试');
      final canAutoSkip = _fsm.recordLoadErrorAndShouldAutoSkip();
      _emit(_snapshot.copyWith(resolveStatus: PlaybackResolveStatus(stage: 'error', error: friendlyErr)));
      if (canAutoSkip && _queueController.queue.length > 1) {
        final nextIdx = _queueController.resolveNextIndex();
        if (nextIdx != index) {
          scheduledAutoSkip = true;
          _scheduleAutoSkip(
            failedIdx: index,
            nextIdx: nextIdx,
            generation: gen,
            delay: isTimeout ? const Duration(seconds: 1) : const Duration(milliseconds: 150),
            cancelToken: cancelToken,
          );
        }
      }
    } finally {
      _fsm.finishTrackSwitch(gen, scheduledAutoSkip: scheduledAutoSkip);
    }
  }

  Future<void> _loadMetadataAsync(MusicTrack track, int expectedIndex) async {
    bool matchesCurrent() => !_disposed && _queueController.currentIndex == expectedIndex &&
        expectedIndex >= 0 && expectedIndex < _snapshot.queue.length &&
        _snapshot.queue[expectedIndex].id == track.id;
    final lyric = await resolver.resolveLyric(track);
    if (lyric != null && matchesCurrent()) _emit(_snapshot.copyWith(lyric: lyric));
    if (track.picUrl == null || !track.picUrl!.startsWith('http')) {
      final pic = await resolver.resolveCoverUrl(track);
      if (pic != null && matchesCurrent()) {
        final updatedQueue = List<MusicTrack>.from(_snapshot.queue);
        updatedQueue[expectedIndex] = updatedQueue[expectedIndex].copyWith(picUrl: pic);
        _emit(_snapshot.copyWith(queue: updatedQueue));
        final cur = mediaItem.value;
        if (cur != null && cur.id == track.id) mediaItem.add(cur.copyWith(artUri: Uri.tryParse(pic)));
      }
    }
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
    final isIdle = _fsm.state.phase == MobilePlaybackPhase.idle ||
        _fsm.state.phase == MobilePlaybackPhase.stopped;
    if (isIdle && _queueController.currentIndex >= 0) {
      final cur = _queueController.currentTrack;
      final pending = cur != null ? _keepAliveController.consumePendingResumeFor(cur.id) : Duration.zero;
      await _loadAndPlayIndex(_queueController.currentIndex,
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
    _keepAliveController.recordPendingResume(_queueController.currentTrack?.id, pos);
    db.setSetting('queue_position_ms', pos.inMilliseconds.toString());
    await eng.pause();
  }

  @override
  Future<void> seek(Duration position) async {
    if (_keepAliveController.pendingResumeTrackId != null) {
      if (position <= Duration.zero) {
        _keepAliveController.clearPendingResume();
      } else {
        _keepAliveController.recordPendingResume(_keepAliveController.pendingResumeTrackId, position);
      }
    }
    await _engineReady.future;
    await _engine?.seek(position);
  }

  @override
  Future<void> skipToNext() async {
    if (_queueController.queue.isNotEmpty) await _loadAndPlayIndex(_queueController.resolveNextIndex());
  }

  @override
  Future<void> skipToPrevious() async {
    if (_queueController.queue.isNotEmpty) await _loadAndPlayIndex(_queueController.resolvePreviousIndex());
  }

  @override
  Future<void> skipToQueueItem(int index) async {
    if (index >= 0 && index < _queueController.queue.length) await _loadAndPlayIndex(index);
  }

  @override
  Future<void> stop() async {
    _keepAliveController.cancel();
    _keepAliveController.clearPendingResume();
    _activeResolveCancel?.cancel('stopped');
    _fsm.markStopped();
    _lastPbState = null;
    try { await _engine?.stop(); } catch (_) {}
    try { await super.stop(); } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> disposeHandler() async {
    _disposed = true;
    _keepAliveController.dispose();
    _activeResolveCancel?.cancel('disposed');
    for (final sub in _subs) { await sub.cancel(); }
    _subs.clear();
    await _jdspAdapter.dispose();
    await _fallbackAdapter.dispose();
    await _stateController.close();
  }
}
