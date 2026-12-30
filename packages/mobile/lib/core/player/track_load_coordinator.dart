import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:dio/dio.dart';

import '../diagnostics/crash_diagnostics.dart';
import '../errors/friendly_error.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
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
    bool bypassPreference = false,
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
      position: Duration.zero,
      bufferedPosition: Duration.zero,
      duration: Duration.zero,
      clearLyric: true,
      resolveStatus: PlaybackResolveStatus(
        stage: 'resolving_primary',
        quality: _resolver.preferredQuality,
      ),
    ));
    _setMediaItem(MediaItem(
      id: track.id,
      title: track.name,
      artist: track.singer,
      album: track.albumName,
      artUri: track.picUrl != null && track.picUrl!.startsWith('http')
          ? Uri.tryParse(track.picUrl!)
          : null,
    ));
    unawaited(loadMetadataAsync(track, index));
    _resolver.prefetchUpcoming(List<MusicTrack>.from(queue), index);

    try {
      final resolved = await _resolver.resolveForPlayback(
        track,
        cancelToken: cancelToken,
        allowNegativeCache: isAutoSkip || allowNegativeCache,
        bypassPreference: bypassPreference,
        onStage: (stage) {
          if (cancelToken.isCancelled || _queueController.currentIndex != index) return;
          _emitSnapshot(_getSnapshot().copyWith(
            resolveStatus: PlaybackResolveStatus(
              stage: stage,
              quality: _resolver.preferredQuality,
            ),
          ));
        },
      );
      if (cancelToken.isCancelled) return;
      _emitSnapshot(_getSnapshot().copyWith(
        resolveStatus: PlaybackResolveStatus(
          stage: 'buffering',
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
          stage: 'ready',
          sourceName: resolved.sourceName,
          quality: resolved.quality,
          fromCache: resolved.fromCache,
        ),
      ));
      await eng.play();
      _resolver.prefetchUpcoming(_queueController.queue, index);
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
        resolveStatus: PlaybackResolveStatus(stage: 'error', error: friendlyErr),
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

  Future<void> loadMetadataAsync(MusicTrack track, int expectedIndex) async {
    bool matches() =>
        !_isDisposed() &&
        _queueController.currentIndex == expectedIndex &&
        expectedIndex >= 0 &&
        expectedIndex < _queueController.queue.length &&
        _queueController.queue[expectedIndex].id == track.id;

    final lyric = await _resolver.resolveLyric(track);
    if (lyric != null && matches()) {
      _emitSnapshot(_getSnapshot().copyWith(lyric: lyric));
    }
    if (track.picUrl == null || !track.picUrl!.startsWith('http')) {
      final pic = await _resolver.resolveCoverUrl(track);
      if (pic != null && matches()) {
        final updated = _queueController.queue[expectedIndex].copyWith(picUrl: pic);
        if (_queueController.updateTrackAt(expectedIndex, updated)) {
          _syncQueue();
          final cur = _getMediaItem();
          if (cur != null && cur.id == track.id) {
            _setMediaItem(cur.copyWith(artUri: Uri.tryParse(pic)));
          }
        }
      }
    }
  }
}
