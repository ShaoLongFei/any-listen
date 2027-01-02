import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:dio/dio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../errors/friendly_error.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import '../utils/cover_url_utils.dart';
import 'pause_keep_alive_controller.dart';
import 'playback_engine_adapter.dart';
import 'playback_fsm.dart';
import 'playback_queue_controller.dart';
import 'playback_state_projector.dart';
import 'player_snapshot.dart';
import 'track_resolver.dart';

/// Coordinates track URL resolution, source loading, async lyric/cover enrichment,
/// error reporting, and delayed auto-skip scheduling for [AnyListenAudioHandler].
class TrackLoadCoordinator {
  TrackLoadCoordinator({
    required this._db,
    required this._resolver,
    required this._fsm,
    required this._queueController,
    required this._keepAliveController,
    required this._stateProjector,
    required this._engineReady,
    required this._getEngine,
    required this._getSnapshot,
    required this._emitSnapshot,
    required this._syncQueue,
    required this._getMediaItem,
    required this._setMediaItem,
    required this._isDisposed,
    this._ensureAudioFocus,
    this._resolveMediaArtUri,
  });

  final MobileDatabase _db;
  final TrackResolver _resolver;
  final MobilePlaybackFsm _fsm;
  final PlaybackQueueController _queueController;
  final PauseKeepAliveController _keepAliveController;
  final PlaybackStateProjector _stateProjector;
  final Future<void> Function() _engineReady;
  final PlaybackEngineAdapter? Function() _getEngine;
  final PlayerSnapshot Function() _getSnapshot;
  final void Function(PlayerSnapshot) _emitSnapshot;
  final void Function() _syncQueue;
  final MediaItem? Function() _getMediaItem;
  final void Function(MediaItem) _setMediaItem;
  final bool Function() _isDisposed;
  final Future<bool> Function()? _ensureAudioFocus;
  final Uri? Function(MusicTrack track)? _resolveMediaArtUri;

  CancelToken? _activeResolveCancel;

  void cancelActive([String reason = 'cancelled']) {
    _activeResolveCancel?.cancel(reason);
  }

  String reportEngineError(String? rawError) {
    CrashDiagnosticsService.instance.recordBreadcrumb('player', 'engine error: $rawError');
    return FriendlyError.report(
      rawError,
      scope: 'player.engine',
      db: _db,
      fallback: '音频播放失败，请稍后重试',
    );
  }

  void scheduleAutoSkip({
    required int failedIdx,
    required int nextIdx,
    required int generation,
    required Duration delay,
    CancelToken? token,
  }) {
    unawaited(Future<void>.delayed(delay, () {
      if (!_isDisposed() &&
          (token == null || !token.isCancelled) &&
          _queueController.currentIndex == failedIdx &&
          _fsm.state.switchGeneration == generation) {
        unawaited(loadAndPlayIndex(nextIdx, isAutoSkip: true));
      } else {
        _fsm.cancelAutoSkip(generation);
      }
    }));
  }

  Future<void> loadAndPlayIndex(
    int index, {
    bool isAutoSkip = false,
    bool allowNegativeCache = false,
    Duration? resumePosition,
  }) async {
    final queue = _queueController.queue;
    if (index < 0 || index >= queue.length) return;
    _keepAliveController.cancel();
    _keepAliveController.clearPendingResume();
    _activeResolveCancel?.cancel('track switched');
    final cancelToken = _activeResolveCancel = CancelToken();

    final gen = _fsm.beginTrackSwitch(resetErrors: !isAutoSkip);
    _queueController.setCurrentIndex(index);
    _syncQueue();
    var scheduledAutoSkip = false;
    var sourceStarted = false;
    final track = queue[index];
    final resumePos =
        (resumePosition != null && resumePosition > Duration.zero) ? resumePosition : null;
    CrashDiagnosticsService.instance.recordBreadcrumb(
      'player',
      'play id=${track.id} src=${track.source} q=${_resolver.preferredQuality}',
    );
    _db.addTrackToPlaylist('last_played', track, prepend: true);
    final preEngine = _getEngine();
    if ((preEngine?.isPlaying ?? false) && !_resolver.hasInstantCache(track)) {
      unawaited(preEngine?.pause());
    }

    _stateProjector.reset();
    _emitSnapshot(_getSnapshot().copyWith(
      currentIndex: index,
      position: resumePos ?? Duration.zero,
      bufferedPosition: Duration.zero,
      duration: Duration.zero,
      clearLyric: true,
      isLyricLoading: true,
      resolveStatus: PlaybackResolveStatus(
        stage: ResolveStage.resolvingPrimary,
        quality: _resolver.preferredQuality,
      ),
    ));
    final fallbackArtUrl = CoverUrlUtils.normalizeUrl(track.picUrl) ??
        _resolver.peekHydratedCoverUrl(track.trackKey);
    _setMediaItem(MediaItem(
      id: track.id,
      title: track.name,
      artist: track.singer,
      album: track.albumName,
      duration: track.durationMs != null
          ? Duration(milliseconds: track.durationMs!)
          : null,
      artUri: _resolveMediaArtUri?.call(track) ??
          (fallbackArtUrl != null ? Uri.tryParse(fallbackArtUrl) : null),
    ));
    unawaited(loadMetadataAsync(track, index, expectedGeneration: gen));
    final upcoming = _queueController.peekUpcomingTracks(TrackResolver.queuePrefetchLookahead);
    _resolver.prefetchUpcoming(List<MusicTrack>.from(queue), index, upcomingOverride: upcoming);

    try {
      final resolved = await _resolver.resolveForPlayback(
        track,
        cancelToken: cancelToken,
        allowNegativeCache: isAutoSkip || allowNegativeCache,
        onStage: (stage) {
          if (cancelToken.isCancelled || _queueController.currentIndex != index) return;
          _emitSnapshot(_getSnapshot().copyWith(
            resolveStatus: PlaybackResolveStatus(
              stage: ResolveStage.fromWire(stage),
              quality: _resolver.preferredQuality,
            ),
          ));
        },
      );
      if (cancelToken.isCancelled) return;
      _emitSnapshot(_getSnapshot().copyWith(
        resolveStatus: PlaybackResolveStatus(
          stage: ResolveStage.buffering,
          sourceName: resolved.sourceName,
          quality: resolved.quality,
          fromCache: resolved.fromCache,
        ),
      ));
      await _engineReady();
      final eng = _getEngine();
      if (cancelToken.isCancelled || _isDisposed() || eng == null) return;
      final seq = _fsm.nextSourceSeq();
      _fsm.markLoadingSource(generation: gen, sourceSeq: seq);
      await eng.setSource(
        url: resolved.localFile?.path ?? resolved.uri.toString(),
        sourceSeq: seq,
        initialPosition: resumePos,
      );
      sourceStarted = true;
      if (cancelToken.isCancelled) return;
      _emitSnapshot(_getSnapshot().copyWith(
        resolveStatus: PlaybackResolveStatus(
          stage: ResolveStage.ready,
          sourceName: resolved.sourceName,
          quality: resolved.quality,
          fromCache: resolved.fromCache,
        ),
      ));
      final focusGranted = await (_ensureAudioFocus?.call() ?? Future<bool>.value(true));
      if (cancelToken.isCancelled || _isDisposed()) return;
      if (focusGranted) {
        await eng.play();
      }
      final nextUpcoming = _queueController.peekUpcomingTracks(TrackResolver.queuePrefetchLookahead);
      _resolver.prefetchUpcoming(_queueController.queue, index, upcomingOverride: nextUpcoming);
    } catch (e) {
      sourceStarted = false;
      if (cancelToken.isCancelled) return;
      CrashDiagnosticsService.instance.recordBreadcrumb(
        'player',
        'resolve error id=${track.id}: $e',
      );
      final isTimeout = e is TimeoutException || e.toString().toLowerCase().contains('timeout');
      final friendlyErr = isTimeout
          ? (_queueController.queue.length > 1 ? '解析超时，即将切换下一首...' : '解析超时')
          : FriendlyError.report(
              e,
              scope: 'player.resolve',
              db: _db,
              fallback: '歌曲加载失败，请稍后重试',
            );
      final canAutoSkip = _fsm.recordLoadErrorAndShouldAutoSkip();
      _emitSnapshot(_getSnapshot().copyWith(
        resolveStatus: PlaybackResolveStatus(
          stage: ResolveStage.error,
          error: friendlyErr,
        ),
      ));
      if (canAutoSkip && _queueController.queue.length > 1) {
        final nextIdx = _queueController.resolveNextIndex();
        if (nextIdx != index) {
          scheduledAutoSkip = true;
          scheduleAutoSkip(
            failedIdx: index,
            nextIdx: nextIdx,
            generation: gen,
            delay: isTimeout ? const Duration(seconds: 1) : const Duration(milliseconds: 150),
            token: cancelToken,
          );
        }
      }
    } finally {
      _fsm.finishTrackSwitch(
        gen,
        scheduledAutoSkip: scheduledAutoSkip,
        keepLoading: sourceStarted,
      );
    }
  }

  Future<void> loadMetadataAsync(
    MusicTrack track,
    int expectedIndex, {
    int? expectedGeneration,
  }) async {
    final generation = expectedGeneration ?? _fsm.state.switchGeneration;
    int? activeTrackIndex() {
      if (_isDisposed()) return null;
      if (_fsm.state.switchGeneration != generation) return null;
      final curIdx = _queueController.currentIndex;
      final q = _queueController.queue;
      if (curIdx >= 0 && curIdx < q.length && q[curIdx].id == track.id) {
        return curIdx;
      }
      return null;
    }

    final lyric = await _resolver.resolveLyric(track);
    if (activeTrackIndex() != null) {
      _emitSnapshot(_getSnapshot().copyWith(
        lyric: lyric,
        clearLyric: lyric == null,
        isLyricLoading: false,
      ));
    }
    if (CoverUrlUtils.normalizeUrl(track.picUrl) == null) {
      final pic = _resolver.peekHydratedCoverUrl(track.trackKey) ??
          await _resolver.resolveCoverUrl(track);
      final matchedIdx = activeTrackIndex();
      if (pic != null && matchedIdx != null) {
        _db.updateTrackCover(track.trackKey, pic);
        final updated = _queueController.queue[matchedIdx].copyWith(picUrl: pic);
        if (_queueController.updateTrackAt(matchedIdx, updated)) {
          _syncQueue();
          final cur = _getMediaItem();
          if (cur != null && cur.id == track.id) {
            final artUri = _resolveMediaArtUri?.call(updated) ?? Uri.tryParse(pic);
            if (artUri != null) {
              _setMediaItem(cur.copyWith(artUri: artUri));
            }
          }
        }
      }
    }
  }
}
