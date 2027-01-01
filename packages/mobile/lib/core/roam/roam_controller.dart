import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../contracts/track_normalizer.dart';
import '../errors/friendly_error.dart';
import '../models/music_models.dart';
import '../player/any_listen_audio_handler.dart';
import 'roam_models.dart';
import 'roam_prewarm_coordinator.dart';
import 'roam_telemetry_tracker.dart';

const int _kReplenishThreshold = 4;
const int _kBatchSize = 14;

class RoamUiState {
  const RoamUiState({
    this.sessionId,
    this.mode = RoamMode.defaultMode,
    this.loading = false,
    this.replenishing = false,
    this.error,
    this.seedSummary = '',
    this.degraded = false,
    this.pivotedNotice,
    this.profile,
    this.selectedColdTags = const [],
    this.reasonByTrackId = const {},
  });

  final String? sessionId;
  final RoamMode mode;
  final bool loading;
  final bool replenishing;
  final String? error;
  final String seedSummary;
  final bool degraded;
  final String? pivotedNotice;
  final RoamProfileSummary? profile;
  final List<String> selectedColdTags;
  final Map<String, RoamTrackReason> reasonByTrackId;

  RoamUiState copyWith({
    String? sessionId,
    bool clearSessionId = false,
    RoamMode? mode,
    bool? loading,
    bool? replenishing,
    String? error,
    bool clearError = false,
    String? seedSummary,
    bool? degraded,
    String? pivotedNotice,
    bool clearPivotedNotice = false,
    RoamProfileSummary? profile,
    List<String>? selectedColdTags,
    Map<String, RoamTrackReason>? reasonByTrackId,
  }) {
    return RoamUiState(
      sessionId: clearSessionId ? null : (sessionId ?? this.sessionId),
      mode: mode ?? this.mode,
      loading: loading ?? this.loading,
      replenishing: replenishing ?? this.replenishing,
      error: clearError ? null : (error ?? this.error),
      seedSummary: seedSummary ?? this.seedSummary,
      degraded: degraded ?? this.degraded,
      pivotedNotice: clearPivotedNotice ? null : (pivotedNotice ?? this.pivotedNotice),
      profile: profile ?? this.profile,
      selectedColdTags: selectedColdTags ?? this.selectedColdTags,
      reasonByTrackId: reasonByTrackId ?? this.reasonByTrackId,
    );
  }
}

/// Manages active 私人漫游 session state, listening-duration feedback tracking,
/// consecutive-skip pivot, and automatic background queue replenishment.
class RoamController extends Notifier<RoamUiState> {
  final RoamTelemetryTracker _telemetry = RoamTelemetryTracker();
  RoamPrewarmCoordinator? _prewarm;
  StreamSubscription<PlayerSnapshot>? _playerSub;
  Timer? _noticeTimer;

  bool _disposed = false;
  bool _replenishInFlight = false;
  bool _pendingPivot = false;

  @override
  RoamUiState build() {
    final services = ref.watch(mobileServicesProvider);
    final profile = services.roamEngine.getProfileSummary();

    _disposed = false;
    _replenishInFlight = false;
    _pendingPivot = false;
    _telemetry.reset();

    _playerSub?.cancel();
    _noticeTimer?.cancel();
    _prewarm?.dispose();
    _prewarm = RoamPrewarmCoordinator(
      startBatch: (mode, tags) => services.roamEngine.start(mode: mode, coldStartTags: tags),
      prefetchTracks: (tracks) {
        if (_disposed) return;
        // Prewarm top 2 Roam tracks while idle without starving Home heads on first launch.
        services.resolver.claimPagePrefetch('roam', tracks, limit: 2);
      },
      canPrewarm: () =>
          !_disposed && !state.loading && !services.audioHandler.snapshot.isRoamActive,
    );
    _playerSub = services.audioHandler.snapshotStream.listen(_onPlayerSnapshot);

    ref.onDispose(() {
      _disposed = true;
      _pendingPivot = false;
      _playerSub?.cancel();
      _noticeTimer?.cancel();
      _prewarm?.dispose();
    });

    // Silently prewarm initial Roam batch & prefetch first 2 tracks in background
    _schedulePrewarm(delay: const Duration(milliseconds: 500));

    return RoamUiState(profile: profile, selectedColdTags: profile.preferredColdTags);
  }

  void _schedulePrewarm({Duration delay = const Duration(milliseconds: 400)}) => _prewarm?.schedule(
      delay: delay, getMode: () => state.mode, getColdTags: () => state.selectedColdTags);

  Future<void> prewarmIfIdle() async {
    if (_disposed) return;
    await _prewarm?.prewarmIfIdle(mode: state.mode, coldTags: state.selectedColdTags);
  }

  void refreshProfile() {
    if (_disposed) return;
    final profile = ref.read(mobileServicesProvider).roamEngine.getProfileSummary();
    state = state.copyWith(
      profile: profile,
      selectedColdTags: state.selectedColdTags.isEmpty && profile.preferredColdTags.isNotEmpty
          ? profile.preferredColdTags
          : state.selectedColdTags,
    );
  }

  void toggleColdTag(String tag) {
    if (_disposed) return;
    final current = List<String>.from(state.selectedColdTags);
    if (current.contains(tag)) {
      current.remove(tag);
    } else if (current.length < 4) {
      current.add(tag);
    }
    state = state.copyWith(selectedColdTags: current);
    _prewarm?.invalidate();
    _schedulePrewarm(delay: const Duration(milliseconds: 600));
  }

  Future<bool> startRoam({
    RoamMode? mode,
    MusicTrack? seedTrack,
    bool forceFresh = false,
  }) async {
    if (_disposed || state.loading) return false;
    _pendingPivot = false;

    final services = ref.read(mobileServicesProvider);
    final targetMode = seedTrack != null ? RoamMode.seed : (mode ?? state.mode);

    // Use prewarmed batch (with prefetched audio!) for instant start when available
    final prewarmed = (!forceFresh && seedTrack == null)
        ? _prewarm?.consumeIfFresh(mode: targetMode, coldTags: state.selectedColdTags)
        : null;
    if (prewarmed == null) {
      _prewarm?.invalidate();
    }

    state = state.copyWith(
        loading: prewarmed == null, clearError: true, clearPivotedNotice: true, mode: targetMode);

    try {
      final resp = prewarmed ??
          await services.roamEngine.start(
              mode: targetMode, seedTrack: seedTrack, coldStartTags: state.selectedColdTags);
      if (_disposed) return false;
      if (resp.tracks.isEmpty) {
        state = state.copyWith(loading: false, error: '暂时没有找到合适的漫游歌曲，请稍后重试');
        return false;
      }

      final reasonMap = {for (final item in resp.tracks) item.track.id: item.reason};
      final tracks = resp.tracks.map((item) => item.track).toList();
      final contextId =
          'roam:${resp.mode.id}:${resp.sessionId.substring(0, resp.sessionId.length.clamp(0, 8))}';

      _telemetry.reset();
      state = state.copyWith(
        sessionId: resp.sessionId, mode: resp.mode, seedSummary: resp.seedSummary,
        degraded: resp.degraded, reasonByTrackId: reasonMap, loading: false,
      );

      await services.audioHandler.playTracks(tracks, startIndex: 0, queueContextId: contextId);
      if (_disposed) return false;
      refreshProfile();
      return true;
    } catch (e) {
      if (_disposed) return false;
      final msg = FriendlyError.report(
          e, scope: 'roam', db: services.db, fallback: '启动漫游失败，请稍后重试');
      state = state.copyWith(loading: false, error: msg);
      return false;
    }
  }

  Future<void> switchMode(RoamMode mode) async {
    if (_disposed || state.loading) return;
    _pendingPivot = false;
    final isActive = ref.read(mobileServicesProvider).audioHandler.snapshot.isRoamActive;
    state = state.copyWith(mode: mode);
    if (isActive) {
      await startRoam(mode: mode, forceFresh: true);
    } else {
      _prewarm?.invalidate();
      _schedulePrewarm(delay: const Duration(milliseconds: 350));
    }
  }

  Future<void> toggleRoamPlay() async {
    if (_disposed) return;
    final handler = ref.read(mobileServicesProvider).audioHandler;
    if (handler.snapshot.isRoamActive) {
      if (handler.snapshot.isPlaying) {
        await handler.pause();
      } else {
        await handler.play();
      }
    } else {
      await startRoam(mode: state.mode == RoamMode.seed ? RoamMode.defaultMode : state.mode);
    }
  }

  Future<void> roamNext() async {
    if (_disposed) return;
    final handler = ref.read(mobileServicesProvider).audioHandler;
    if (!handler.snapshot.isRoamActive) return;
    _flushCurrentTrackTelemetry();
    await handler.skipToNext();
  }

  Future<void> roamLikeCurrent() async {
    if (_disposed) return;
    final services = ref.read(mobileServicesProvider);
    final track = services.audioHandler.snapshot.currentTrack;
    if (track == null) return;

    final alreadyLoved = services.db.isTrackInPlaylist('love', track.id);
    if (alreadyLoved) {
      services.db.removeTrackFromPlaylist('love', track.id);
      unawaited(services.downloadService.onUserPlaylistTracksRemoved('love', [track]));
    } else {
      services.db.addTrackToPlaylist('love', track, prepend: true);
      unawaited(services.downloadService.onUserPlaylistTracksAdded('love', [track]));
    }
    ref.read(libraryRevisionProvider.notifier).bump();

    if (!alreadyLoved && state.sessionId != null) {
      services.roamEngine.feedback(
        sessionId: state.sessionId!,
        track: track,
        event: RoamFeedbackType.like,
        tags: state.reasonByTrackId[track.id]?.tags,
      );
      _telemetry.markReported();
      refreshProfile();
    }
  }

  Future<void> roamDislikeCurrent() async {
    if (_disposed) return;
    final services = ref.read(mobileServicesProvider);
    final snap = services.audioHandler.snapshot;
    final track = snap.currentTrack;
    if (track == null || !snap.isRoamActive) return;

    _telemetry.markReported();
    var shouldPivot = false;
    if (state.sessionId != null) {
      final res = services.roamEngine.feedback(
        sessionId: state.sessionId!,
        track: track,
        event: RoamFeedbackType.dislike,
        tags: state.reasonByTrackId[track.id]?.tags,
      );
      shouldPivot = res.shouldRefreshUpcoming;
    }

    if (shouldPivot) {
      await _refreshUpcomingAfterPivot();
    }
    if (_disposed) return;
    await services.audioHandler.skipToNext();
    if (_disposed) return;
    refreshProfile();
  }

  Future<void> roamFromCurrentTrack() async {
    if (_disposed) return;
    final track = ref.read(mobileServicesProvider).audioHandler.snapshot.currentTrack;
    if (track == null) return;
    await startRoam(mode: RoamMode.seed, seedTrack: track);
  }

  void _onPlayerSnapshot(PlayerSnapshot snap) {
    if (_disposed) return;
    final events = _telemetry.onSnapshot(snap, hasActiveSession: state.sessionId != null);
    for (final evt in events) {
      _reportFeedback(evt.track, evt.event);
    }
    if (!snap.isRoamActive || state.sessionId == null) return;

    if (snap.currentIndex >= 0) {
      final remaining = snap.queue.length - 1 - snap.currentIndex;
      if (remaining <= _kReplenishThreshold && !_replenishInFlight && !state.loading) {
        unawaited(_runQueueUpdate(isPivot: false, snap: snap));
      }
    }
  }

  void _flushCurrentTrackTelemetry() {
    if (_disposed || state.sessionId == null) return;
    final evt = _telemetry.flushCurrent();
    if (evt != null) _reportFeedback(evt.track, evt.event);
  }

  void _reportFeedback(MusicTrack track, RoamFeedbackType event) {
    if (_disposed) return;
    final sid = state.sessionId;
    if (sid == null) return;
    final res = ref.read(mobileServicesProvider).roamEngine.feedback(
          sessionId: sid,
          track: track,
          event: event,
          tags: state.reasonByTrackId[track.id]?.tags,
        );
    if (res.shouldRefreshUpcoming) unawaited(_refreshUpcomingAfterPivot());
  }

  Future<void> _refreshUpcomingAfterPivot() async {
    if (_disposed || state.sessionId == null) return;
    if (_replenishInFlight) {
      _pendingPivot = true;
      return;
    }
    final snap = ref.read(mobileServicesProvider).audioHandler.snapshot;
    if (!snap.isRoamActive) return;
    await _runQueueUpdate(isPivot: true, snap: snap);
  }

  Future<void> _runQueueUpdate({required bool isPivot, required PlayerSnapshot snap}) async {
    if (_disposed || _replenishInFlight) return;
    final sid = state.sessionId;
    if (sid == null) return;
    _replenishInFlight = true;
    state = state.copyWith(replenishing: true);

    final services = ref.read(mobileServicesProvider);
    try {
      final expectedContextId = snap.queueContextId;
      final excludeFps =
          snap.queue.map((t) => TrackNormalizer.trackFingerprint(t.name, t.singer)).toList();
      final resp = await services.roamEngine.nextBatch(
        sessionId: sid,
        excludeFingerprints: excludeFps,
        batchSize: _kBatchSize,
      );
      if (_disposed ||
          resp.tracks.isEmpty ||
          !services.audioHandler.snapshot.isRoamActive ||
          services.audioHandler.snapshot.queueContextId != expectedContextId ||
          state.sessionId != sid) {
        return;
      }

      final nextReasons = Map<String, RoamTrackReason>.from(state.reasonByTrackId);
      for (final item in resp.tracks) {
        nextReasons[item.track.id] = item.reason;
      }
      final tracks = resp.tracks.map((item) => item.track).toList();

      if (isPivot) {
        services.audioHandler.replaceUpcomingQueue(tracks, expectedContextId: expectedContextId);
        _noticeTimer?.cancel();
        state = state.copyWith(
            reasonByTrackId: nextReasons, pivotedNotice: '检测到连续切歌，已为你切换一批新口味');
        _noticeTimer = Timer(const Duration(seconds: 5), () {
          if (!_disposed) state = state.copyWith(clearPivotedNotice: true);
        });
      } else {
        state = state.copyWith(reasonByTrackId: nextReasons, degraded: resp.degraded);
        services.audioHandler.appendTracksToQueue(tracks, expectedContextId: expectedContextId);
      }
    } catch (_) {
    } finally {
      _replenishInFlight = false;
      final runPendingPivot = _pendingPivot;
      _pendingPivot = false;
      if (!_disposed) {
        state = state.copyWith(replenishing: false);
        if (runPendingPivot &&
            state.sessionId != null &&
            services.audioHandler.snapshot.isRoamActive) {
          unawaited(_refreshUpcomingAfterPivot());
        }
      }
    }
  }
}

final roamControllerProvider =
    NotifierProvider<RoamController, RoamUiState>(RoamController.new);
