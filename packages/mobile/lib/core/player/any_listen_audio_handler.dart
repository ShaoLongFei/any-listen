import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:just_audio/just_audio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../storage/mobile_database.dart';
import '../utils/cover_url_utils.dart';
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
    final audioPlayer = player ??
        AudioPlayer(
          audioPipeline: fx.buildFallbackAudioPipeline(),
          handleInterruptions: false,
          handleAudioSessionActivation: false,
        );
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
      onPause: () => _pauseInternal(clearInterruptionResume: false),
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
      ensureAudioFocus: _sessionCoordinator.activate,
      resolveMediaArtUri: resolveMediaArtUriForTrack,
    );
    _init();
  }

  static const int osQueueWindowSize = 50;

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
  StreamSubscription<NetworkProbeSnapshot>? _networkSub;
  PlaybackEngineAdapter? _engine;
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  final LoudnessNormalizer _loudnessNormalizer = const LoudnessNormalizer();
  LoudnessNormalizationResult _activeLoudnessResult = LoudnessNormalizationResult.unity;
  double _sessionVolumeFactor = 1.0;
  double _lastBroadcastSpeed = 1.0;
  String? _predictivePrefetchedKey;
  DateTime? _lastPositionPersistedAt;
  String? _midPlaybackRetryKey;
  String? _pendingNetworkRecoveryTrackId;
  Duration _pendingNetworkRecoveryPosition = Duration.zero;
  NetworkQualityTier? _lastNetworkTier;
  int _osQueueWindowStart = 0;
  int _osQueueWindowLength = 0;
  bool _disposed = false;

  PlayerSnapshot get snapshot => _snapshot;
  Stream<PlayerSnapshot> get snapshotStream => _stateController.stream;
  bool get hasActivePauseKeepAliveTimer => _keepAliveController.isActive;

  @visibleForTesting
  int get osQueueWindowStartForTest => _osQueueWindowStart;
  @visibleForTesting
  int get osQueueWindowLengthForTest => _osQueueWindowLength;
  @visibleForTesting
  AudioSessionCoordinator get sessionCoordinatorForTest => _sessionCoordinator;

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

  static AudioProcessingState mapProcessingStateForService(
    EngineProcessingState state, {
    required bool isSwitchingTrack,
  }) =>
      MobilePlaybackFsm.mapProcessingStateForService(
        state,
        isSwitchingTrack: isSwitchingTrack,
      );

  /// Resolves the best OS-visible `artUri` for [track], preferring a local
  /// downloaded cover `Uri.file(...)` when available so offline notifications
  /// still show album art.
  Uri? resolveMediaArtUriForTrack(MusicTrack track) {
    final store = resolver.downloadStore;
    if (store != null) {
      final rec = store.getDownloadedTrack(track.trackKey);
      final coverKey = rec?.coverFileKey;
      if (coverKey != null &&
          coverKey.isNotEmpty &&
          store.coverFileExists(coverKey)) {
        try {
          return Uri.file(store.coverFileFor(coverKey).path);
        } catch (_) {}
      }
    }
    final normalized = CoverUrlUtils.normalizeUrl(track.picUrl) ??
        resolver.peekHydratedCoverUrl(track.trackKey);
    if (normalized != null) {
      return Uri.tryParse(normalized);
    }
    return null;
  }

  MediaItem _buildMediaItem(MusicTrack track) {
    return MediaItem(
      id: track.id,
      title: track.name,
      artist: track.singer,
      album: track.albumName,
      duration: track.durationMs != null
          ? Duration(milliseconds: track.durationMs!)
          : null,
      artUri: resolveMediaArtUriForTrack(track),
    );
  }

  int? _osQueueIndexFor(int fullIndex) {
    if (fullIndex < 0 || _osQueueWindowLength <= 0) return null;
    final relative = fullIndex - _osQueueWindowStart;
    if (relative < 0 || relative >= _osQueueWindowLength) return null;
    return relative;
  }

  void _syncOsQueue() {
    final q = _queueController.queue;
    if (q.isEmpty) {
      _osQueueWindowStart = 0;
      _osQueueWindowLength = 0;
      queue.add(const <MediaItem>[]);
      return;
    }
    final cur = _queueController.currentIndex.clamp(0, q.length - 1);
    final half = osQueueWindowSize ~/ 2;
    var start = (cur - half).clamp(0, q.length);
    var end = (start + osQueueWindowSize).clamp(0, q.length);
    if (end - start < osQueueWindowSize && start > 0) {
      start = (end - osQueueWindowSize).clamp(0, q.length);
    }
    _osQueueWindowStart = start;
    _osQueueWindowLength = end - start;
    queue.add([
      for (var i = start; i < end; i++) _buildMediaItem(q[i]),
    ]);
  }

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
    _syncOsQueue();
  }

  void _prefetchIfActive() {
    if (_queueController.currentIndex >= 0) {
      final upcoming = _queueController.peekUpcomingTracks(TrackResolver.queuePrefetchLookahead);
      resolver.prefetchUpcoming(
        _queueController.queue,
        _queueController.currentIndex,
        upcomingOverride: upcoming,
      );
    }
  }

  void _persistQueuePosition(String? trackId, Duration position) {
    if (trackId == null || trackId.isEmpty) return;
    db.setSetting('queue_position_ms', position.inMilliseconds.toString());
    db.setSetting('queue_position_track_id', trackId);
    _lastPositionPersistedAt = DateTime.now();
  }

  void _persistPositionThrottled(Duration position) {
    final cur = _queueController.currentTrack;
    if (cur == null || position <= Duration.zero) return;
    final now = DateTime.now();
    if (_lastPositionPersistedAt == null ||
        now.difference(_lastPositionPersistedAt!) >= const Duration(seconds: 10)) {
      _persistQueuePosition(cur.id, position);
    }
  }

  void _clearPendingNetworkRecovery() {
    _pendingNetworkRecoveryTrackId = null;
    _pendingNetworkRecoveryPosition = Duration.zero;
  }

  void _onNetworkProbeChanged(NetworkProbeSnapshot snap) {
    final prevTier = _lastNetworkTier;
    _lastNetworkTier = snap.tier;
    if (_disposed) return;
    if (prevTier == NetworkQualityTier.offline &&
        snap.tier != NetworkQualityTier.offline &&
        _pendingNetworkRecoveryTrackId != null) {
      final cur = _queueController.currentTrack;
      if (cur != null && cur.id == _pendingNetworkRecoveryTrackId && _queueController.currentIndex >= 0) {
        final resumePos = _pendingNetworkRecoveryPosition;
        _clearPendingNetworkRecovery();
        unawaited(_recoverCurrentTrack(
          index: _queueController.currentIndex,
          resumePosition: resumePos,
        ));
      } else {
        _clearPendingNetworkRecovery();
      }
    }
  }

  Future<void> _recoverCurrentTrack({
    required int index,
    required Duration resumePosition,
  }) async {
    if (_disposed || _queueController.currentIndex != index) return;
    try {
      await resolver.cacheProxy.ensureRunning();
    } catch (_) {}
    if (_disposed || _queueController.currentIndex != index) return;
    await _trackLoader.loadAndPlayIndex(
      index,
      isAutoSkip: true,
      allowNegativeCache: false,
      resumePosition: resumePosition > Duration.zero ? resumePosition : null,
    );
    unawaited(_applyNormalizedPlaybackVolume());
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
      _persistQueuePosition(currentTrack.id, _snapshot.position);
    }
    CrashDiagnosticsService.instance.recordBreadcrumb(
        'player', 'pause keep-alive expired (${pauseKeepAliveDuration.inMinutes}m); releasing FGS');
    _fsm.markStopped();
    try { await _engine?.stop(); } catch (_) {}
    await _sessionCoordinator.deactivate();
    _emit(_snapshot.copyWith(isPlaying: false));
    _stateProjector.recordManualState(
      processingState: EngineProcessingState.idle,
      playing: false,
    );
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
      final savedPosMs = int.tryParse(db.getSetting('queue_position_ms') ?? '') ?? 0;
      final savedPosTrackId = db.getSetting('queue_position_track_id');
      final canRestorePos = savedPosMs > 0 &&
          (savedPosTrackId == null || savedPosTrackId.isEmpty || savedPosTrackId == cur.id);
      if (canRestorePos) {
        final savedPos = Duration(milliseconds: savedPosMs);
        _keepAliveController.recordPendingResume(cur.id, savedPos);
        _emit(_snapshot.copyWith(position: savedPos));
      }
      mediaItem.add(_buildMediaItem(cur));
      unawaited(_trackLoader.loadMetadataAsync(cur, _queueController.currentIndex));
      resolver.claimPagePrefetch('restored_head', [cur], limit: 1);
    }

    await _sessionCoordinator.init();
    final eng = _engine;
    if (eng != null && !_disposed) _engineSub = eng.eventStream.listen(_onEngineEvent);
    final probe = resolver.networkProbe;
    if (probe != null && !_disposed) {
      _lastNetworkTier = probe.snapshot.tier;
      _networkSub = probe.stream.listen(_onNetworkProbeChanged);
    }
    if (!_disposed) {
      _lastBroadcastSpeed = soundEffects.state.speed;
      _fxSub = soundEffects.stream.listen((fxState) {
        unawaited(_applyNormalizedPlaybackVolume());
        if ((fxState.speed - _lastBroadcastSpeed).abs() > 0.001) {
          _lastBroadcastSpeed = fxState.speed;
          playbackState.add(playbackState.value.copyWith(
            speed: fxState.speed,
            updatePosition: _snapshot.position,
          ));
        }
      });
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  void _onEngineEvent(NormalizedEngineEvent event) {
    if (_disposed || !_fsm.acceptEngineEvent(sourceSeq: event.sourceSeq)) return;
    final hasError = event.errorMessage != null && event.errorMessage!.isNotEmpty;
    final failedIdx = _queueController.currentIndex;
    final failedTrack = _queueController.currentTrack;
    var willAutoSkip = false;
    var willRetryCurrent = false;
    var waitingForNetwork = false;
    var nextIdxOnError = failedIdx;
    if (hasError) {
      final isOffline = resolver.networkProbe?.snapshot.tier == NetworkQualityTier.offline;
      if (isOffline && failedTrack != null) {
        waitingForNetwork = true;
        _pendingNetworkRecoveryTrackId = failedTrack.id;
        _pendingNetworkRecoveryPosition = event.position;
        _fsm.markErrorIdle();
      } else {
        final retryKey = '${failedTrack?.id ?? ''}@${event.sourceSeq}';
        final shouldRetryCurrent = failedTrack != null &&
            failedIdx >= 0 &&
            event.position > Duration.zero &&
            _midPlaybackRetryKey != retryKey;
        if (shouldRetryCurrent) {
          _midPlaybackRetryKey = retryKey;
          willRetryCurrent = true;
          _fsm.markAutoSkipping();
        } else if (_fsm.recordLoadErrorAndShouldAutoSkip() &&
            failedIdx >= 0 &&
            _queueController.queue.length > 1) {
          nextIdxOnError = _queueController.resolveNextIndex();
          willAutoSkip = nextIdxOnError != failedIdx;
          if (willAutoSkip) {
            _fsm.markAutoSkipping();
          } else {
            _fsm.markErrorIdle();
          }
        } else {
          _fsm.markErrorIdle();
        }
      }
    } else {
      _fsm.onEngineState(processingState: event.processingState, playing: event.playing, sourceSeq: event.sourceSeq);
    }

    final effectivePlaying = hasError ? false : event.playing;
    final friendlyErr = hasError
        ? (waitingForNetwork
            ? '网络已断开，恢复后将自动续播'
            : willRetryCurrent
                ? '网络波动，正在断点续连...'
                : _trackLoader.reportEngineError(event.errorMessage))
        : null;
    final prevDur = _snapshot.duration;
    _emit(_snapshot.copyWith(
      isPlaying: effectivePlaying, position: event.position, bufferedPosition: event.bufferedPosition,
      duration: event.duration > Duration.zero ? event.duration : prevDur,
      resolveStatus: hasError
          ? PlaybackResolveStatus(stage: ResolveStage.error, error: friendlyErr)
          : null,
    ));
    if (event.duration > Duration.zero && event.duration != prevDur) {
      final cur = mediaItem.value;
      if (cur != null) mediaItem.add(cur.copyWith(duration: event.duration));
    }

    final effectiveDuration = event.duration > Duration.zero ? event.duration : prevDur;
    if (effectivePlaying) {
      _clearPendingNetworkRecovery();
      _keepAliveController.cancel();
      _persistPositionThrottled(event.position);
      _maybeTriggerPredictiveNextPrefetch(
        position: event.position,
        duration: effectiveDuration,
        isPlaying: true,
      );
    } else if (((hasError && !willAutoSkip && !willRetryCurrent) ||
            (!hasError &&
                !_fsm.state.isSwitchingTrack &&
                event.processingState == EngineProcessingState.ready)) &&
        !_keepAliveController.isActive) {
      _keepAliveController.arm();
    }

    final eng = _engine;
    final activeSpeed = eng is JustAudioEngineAdapter ? eng.player.speed : soundEffects.state.speed;
    final osQueueIdx = _osQueueIndexFor(failedIdx);
    if (_stateProjector.shouldBroadcastPlaybackState(
      event,
      effectivePlaying: effectivePlaying,
      isJamesDsp: eng is JamesDspEngineAdapter,
      hasError: hasError,
      speed: activeSpeed,
      queueIndex: osQueueIdx,
    )) {
      playbackState.add(_stateProjector.buildPlaybackState(
        current: playbackState.value, event: event, effectivePlaying: effectivePlaying,
        isSwitchingTrack: _fsm.state.isSwitchingTrack,
        speed: activeSpeed,
        queueIndex: osQueueIdx,
      ));
    }

    if (hasError) {
      if (willRetryCurrent) {
        unawaited(_recoverCurrentTrack(
          index: failedIdx,
          resumePosition: event.position,
        ));
      } else if (willAutoSkip) {
        _trackLoader.scheduleAutoSkip(
          failedIdx: failedIdx, nextIdx: nextIdxOnError,
          generation: _fsm.state.switchGeneration, delay: const Duration(milliseconds: 200),
        );
      }
      return;
    }
    if (event.processingState == EngineProcessingState.completed &&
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

  void addToQueueNext(MusicTrack track) {
    _resetPredictivePrefetch();
    _queueController.addToQueueNext(track);
    _syncQueueToSnapshot();
  }

  void removeFromQueue(int index) {
    _resetPredictivePrefetch();
    final res = _queueController.removeAt(index);
    if (!res.changed) return;
    if (res.becameEmpty) {
      unawaited(stop());
      _emit(_snapshot.copyWith(
        queue: const [],
        currentIndex: -1,
        clearQueueContext: true,
        isPlaying: false,
        position: Duration.zero,
        bufferedPosition: Duration.zero,
        duration: Duration.zero,
        clearLyric: true,
        isLyricLoading: false,
        resolveStatus: const PlaybackResolveStatus(),
      ));
      _syncOsQueue();
      mediaItem.add(null);
      return;
    }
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
      queue: const [],
      currentIndex: -1,
      clearQueueContext: true,
      isPlaying: false,
      position: Duration.zero,
      bufferedPosition: Duration.zero,
      duration: Duration.zero,
      clearLyric: true,
      isLyricLoading: false,
      resolveStatus: const PlaybackResolveStatus(),
    ));
    _syncOsQueue();
    mediaItem.add(null);
  }

  void cycleLoopMode() {
    _resetPredictivePrefetch();
    _queueController.cycleLoopMode();
    _emit(_snapshot.copyWith(loopMode: _queueController.loopMode));
    _prefetchIfActive();
  }

  /// Explicitly retries the current track (bypassing negative cache), used by UI retry buttons.
  Future<void> retryCurrentTrack() async {
    _clearPendingNetworkRecovery();
    _midPlaybackRetryKey = null;
    if (_queueController.currentIndex >= 0) {
      await _trackLoader.loadAndPlayIndex(
        _queueController.currentIndex,
        allowNegativeCache: false,
        resumePosition: _snapshot.position > Duration.zero ? _snapshot.position : null,
      );
      unawaited(_applyNormalizedPlaybackVolume());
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
    _clearPendingNetworkRecovery();
    _sessionCoordinator.clearPendingInterruptionResume();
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
    final focusGranted = await _sessionCoordinator.activate();
    if (!focusGranted || _disposed) return;
    _keepAliveController.clearPendingResume();
    if (phase == MobilePlaybackPhase.completed) {
      await _engine?.seek(Duration.zero);
    }
    await _engine?.play();
  }

  @override
  Future<void> pause() => _pauseInternal(clearInterruptionResume: true);

  Future<void> _pauseInternal({required bool clearInterruptionResume}) async {
    _clearPendingNetworkRecovery();
    if (clearInterruptionResume) {
      _sessionCoordinator.clearPendingInterruptionResume();
    }
    _keepAliveController.arm();
    await _engineReady.future;
    final eng = _engine;
    if (eng == null) return;
    final pos = eng.position;
    final curTrack = _queueController.currentTrack;
    if (pos > Duration.zero && curTrack != null) {
      _keepAliveController.recordPendingResume(curTrack.id, pos);
      _persistQueuePosition(curTrack.id, pos);
    } else if (curTrack != null) {
      _persistQueuePosition(curTrack.id, Duration.zero);
    }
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

  /// Plays the track at the full-queue index [index] (for in-app UI callers).
  Future<void> playQueueIndex(int index) async {
    _resetPredictivePrefetch();
    if (index >= 0 && index < _queueController.queue.length) {
      await _trackLoader.loadAndPlayIndex(index);
      unawaited(_applyNormalizedPlaybackVolume());
    }
  }

  /// OS MediaSession callback receiving an index relative to the sliding
  /// [osQueueWindowSize]-item window published by [_syncOsQueue].
  @override
  Future<void> skipToQueueItem(int index) async {
    if (index < 0 || index >= _osQueueWindowLength) return;
    await playQueueIndex(_osQueueWindowStart + index);
  }

  @override
  Future<void> stop() async {
    _clearPendingNetworkRecovery();
    _resetPredictivePrefetch();
    _keepAliveController.cancel();
    _keepAliveController.clearPendingResume();
    _trackLoader.cancelActive('stopped');
    _fsm.markStopped();
    _stateProjector.reset();
    _emit(_snapshot.copyWith(isPlaying: false));
    try { await _engine?.stop(); } catch (_) {}
    await _sessionCoordinator.deactivate();
    playbackState.add(playbackState.value.copyWith(
      playing: false,
      processingState: AudioProcessingState.idle,
    ));
    try { await super.stop(); } catch (_) {}
    await _keepAlive.releaseForegroundService();
  }

  Future<void> disposeHandler() async {
    _disposed = true;
    _clearPendingNetworkRecovery();
    _resetPredictivePrefetch();
    _keepAliveController.dispose();
    _trackLoader.cancelActive('disposed');
    await _engineSub?.cancel();
    _engineSub = null;
    await _fxSub?.cancel();
    _fxSub = null;
    await _networkSub?.cancel();
    _networkSub = null;
    await _sessionCoordinator.dispose();
    await _jdspAdapter.dispose();
    await _fallbackAdapter.dispose();
    await _stateController.close();
  }
}
