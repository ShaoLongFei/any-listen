import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../errors/friendly_error.dart';
import '../models/music_models.dart';
import '../player/any_listen_audio_handler.dart';
import 'roam_models.dart';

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
  StreamSubscription<PlayerSnapshot>? _playerSub;
  Timer? _noticeTimer;
  Timer? _prewarmTimer;

  // Background prewarmed Roam batch so tapping "开始漫游" starts instantly with prefetched audio
  RoamBatchResponse? _prewarmedBatch;
  String? _prewarmedKey;
  DateTime? _prewarmedAt;
  bool _prewarmInFlight = false;
  bool _disposed = false;

  // Per-track listening telemetry
  String? _trackedTrackId;
  MusicTrack? _trackedTrack;
  double _listenedSec = 0;
  double _lastPositionSec = 0;
  double _trackedDurationSec = 0;
  bool _reportedCurrent = false;
  bool _replenishInFlight = false;

  @override
  RoamUiState build() {
    final services = ref.watch(mobileServicesProvider);
    final profile = services.roamEngine.getProfileSummary();

    _disposed = false;
    _playerSub?.cancel();
    _playerSub = services.audioHandler.snapshotStream.listen(_onPlayerSnapshot);
    ref.onDispose(() {
      _disposed = true;
      _playerSub?.cancel();
      _noticeTimer?.cancel();
      _prewarmTimer?.cancel();
    });

    // Silently prewarm initial Roam batch & prefetch first 2 tracks in background
    _schedulePrewarm(delay: const Duration(milliseconds: 500));

    return RoamUiState(
      profile: profile,
      selectedColdTags: profile.preferredColdTags,
    );
  }

  String _prewarmKeyFor(RoamMode mode, List<String> coldTags) {
    final sorted = List<String>.from(coldTags)..sort();
    return '${mode.id}|${sorted.join(",")}';
  }

  void _schedulePrewarm({Duration delay = const Duration(milliseconds: 400)}) {
    _prewarmTimer?.cancel();
    _prewarmTimer = Timer(delay, () {
      if (!_disposed) {
        unawaited(prewarmIfIdle());
      }
    });
  }

  Future<void> prewarmIfIdle() async {
    if (_disposed || _prewarmInFlight || state.loading) return;
    final services = ref.read(mobileServicesProvider);
    if (services.audioHandler.snapshot.isRoamActive) return;

    final targetMode = state.mode == RoamMode.seed ? RoamMode.defaultMode : state.mode;
    final tags = List<String>.from(state.selectedColdTags);
    final key = _prewarmKeyFor(targetMode, tags);
    if (_prewarmedBatch != null &&
        _prewarmedKey == key &&
        _prewarmedAt != null &&
        DateTime.now().difference(_prewarmedAt!) < const Duration(minutes: 15)) {
      return;
    }

    _prewarmInFlight = true;
    try {
      final resp = await services.roamEngine.start(
        mode: targetMode,
        coldStartTags: tags,
      );
      if (_disposed || resp.tracks.isEmpty) return;
      _prewarmedBatch = resp;
      _prewarmedKey = key;
      _prewarmedAt = DateTime.now();

      // Prewarm top 2 Roam tracks while idle so tapping "开始漫游" starts instantly
      // without starving Home recommended songlist heads on first launch (once Roam starts,
      // prefetchUpcoming expands immediately to 15 tracks).
      services.resolver.claimPagePrefetch(
        'roam',
        resp.tracks.map((e) => e.track).toList(),
        limit: 2,
      );
    } catch (_) {
      // Silent background prewarm
    } finally {
      _prewarmInFlight = false;
    }
  }

  void refreshProfile() {
    final services = ref.read(mobileServicesProvider);
    final profile = services.roamEngine.getProfileSummary();
    state = state.copyWith(
      profile: profile,
      selectedColdTags: state.selectedColdTags.isEmpty && profile.preferredColdTags.isNotEmpty
          ? profile.preferredColdTags
          : state.selectedColdTags,
    );
  }

  void toggleColdTag(String tag) {
    final current = List<String>.from(state.selectedColdTags);
    if (current.contains(tag)) {
      current.remove(tag);
    } else if (current.length < 4) {
      current.add(tag);
    }
    state = state.copyWith(selectedColdTags: current);
    _prewarmedBatch = null;
    _schedulePrewarm(delay: const Duration(milliseconds: 600));
  }

  Future<bool> startRoam({
    RoamMode? mode,
    MusicTrack? seedTrack,
    bool forceFresh = false,
  }) async {
    if (state.loading) return false;
    final services = ref.read(mobileServicesProvider);
    final targetMode = seedTrack != null ? RoamMode.seed : (mode ?? state.mode);
    final key = _prewarmKeyFor(targetMode, state.selectedColdTags);

    // Use prewarmed batch (with prefetched audio!) for instant start when available
    RoamBatchResponse? prewarmed;
    if (!forceFresh &&
        seedTrack == null &&
        _prewarmedBatch != null &&
        _prewarmedKey == key &&
        _prewarmedAt != null &&
        DateTime.now().difference(_prewarmedAt!) < const Duration(minutes: 15)) {
      prewarmed = _prewarmedBatch;
      _prewarmedBatch = null;
      _prewarmedKey = null;
    }

    state = state.copyWith(
      loading: prewarmed == null,
      clearError: true,
      clearPivotedNotice: true,
      mode: targetMode,
    );

    try {
      final resp = prewarmed ??
          await services.roamEngine.start(
            mode: targetMode,
            seedTrack: seedTrack,
            coldStartTags: state.selectedColdTags,
          );
      if (resp.tracks.isEmpty) {
        state = state.copyWith(
          loading: false,
          error: '暂时没有找到合适的漫游歌曲，请稍后重试',
        );
        return false;
      }

      final reasonMap = <String, RoamTrackReason>{
        for (final item in resp.tracks) item.track.id: item.reason,
      };
      final tracks = resp.tracks.map((item) => item.track).toList();
      final contextId =
          'roam:${resp.mode.id}:${resp.sessionId.substring(0, resp.sessionId.length.clamp(0, 8))}';

      _resetTrackTelemetry();
      state = state.copyWith(
        sessionId: resp.sessionId,
        mode: resp.mode,
        seedSummary: resp.seedSummary,
        degraded: resp.degraded,
        reasonByTrackId: reasonMap,
        loading: false,
      );

      await services.audioHandler.playTracks(
        tracks,
        startIndex: 0,
        queueContextId: contextId,
      );
      refreshProfile();
      return true;
    } catch (e) {
      final msg = FriendlyError.report(
        e,
        scope: 'roam',
        db: services.db,
        fallback: '启动漫游失败，请稍后重试',
      );
      state = state.copyWith(
        loading: false,
        error: msg,
      );
      return false;
    }
  }

  Future<void> switchMode(RoamMode mode) async {
    if (state.loading) return;
    final isActive = ref.read(mobileServicesProvider).audioHandler.snapshot.isRoamActive;
    state = state.copyWith(mode: mode);
    if (isActive) {
      await startRoam(mode: mode, forceFresh: true);
    } else {
      _prewarmedBatch = null;
      _schedulePrewarm(delay: const Duration(milliseconds: 350));
    }
  }

  Future<void> toggleRoamPlay() async {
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
    final handler = ref.read(mobileServicesProvider).audioHandler;
    if (!handler.snapshot.isRoamActive) return;
    _flushCurrentTrackTelemetry();
    await handler.skipToNext();
  }

  Future<void> roamLikeCurrent() async {
    final services = ref.read(mobileServicesProvider);
    final track = services.audioHandler.snapshot.currentTrack;
    if (track == null) return;

    final alreadyLoved = services.db.isTrackInPlaylist('love', track.id);
    if (alreadyLoved) {
      services.db.removeTrackFromPlaylist('love', track.id);
      unawaited(
        services.downloadService.onUserPlaylistTracksRemoved('love', [track]),
      );
    } else {
      services.db.addTrackToPlaylist('love', track, prepend: true);
      unawaited(
        services.downloadService.onUserPlaylistTracksAdded('love', [track]),
      );
    }
    ref.read(libraryRevisionProvider.notifier).bump();

    if (!alreadyLoved && state.sessionId != null) {
      services.roamEngine.feedback(
        sessionId: state.sessionId!,
        track: track,
        event: RoamFeedbackType.like,
        tags: state.reasonByTrackId[track.id]?.tags,
      );
      _reportedCurrent = true;
      refreshProfile();
    }
  }

  Future<void> roamDislikeCurrent() async {
    final services = ref.read(mobileServicesProvider);
    final snap = services.audioHandler.snapshot;
    final track = snap.currentTrack;
    if (track == null || !snap.isRoamActive) return;

    _reportedCurrent = true;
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
    await services.audioHandler.skipToNext();
    refreshProfile();
  }

  Future<void> roamFromCurrentTrack() async {
    final track = ref.read(mobileServicesProvider).audioHandler.snapshot.currentTrack;
    if (track == null) return;
    await startRoam(mode: RoamMode.seed, seedTrack: track);
  }

  void _onPlayerSnapshot(PlayerSnapshot snap) {
    if (!snap.isRoamActive || state.sessionId == null) {
      _resetTrackTelemetry();
      return;
    }

    final current = snap.currentTrack;
    if (current != null) {
      if (_trackedTrackId != current.id) {
        if (_trackedTrack != null && !_reportedCurrent) {
          _flushCurrentTrackTelemetry();
        }
        _trackedTrackId = current.id;
        _trackedTrack = current;
        _listenedSec = 0;
        _lastPositionSec = snap.position.inMilliseconds / 1000.0;
        _trackedDurationSec = snap.duration.inMilliseconds / 1000.0;
        _reportedCurrent = false;
      } else {
        final posSec = snap.position.inMilliseconds / 1000.0;
        final durSec = snap.duration.inMilliseconds / 1000.0;
        if (durSec > 0) _trackedDurationSec = durSec;
        if (snap.isPlaying && posSec > _lastPositionSec) {
          final delta = posSec - _lastPositionSec;
          if (delta > 0 && delta < 3.0) {
            _listenedSec += delta;
          }
        }
        _lastPositionSec = posSec;

        // Record playError feedback if resolver exhausted all waves on this track
        if (!_reportedCurrent && snap.resolveStatus.stage == 'error') {
          _reportFeedback(current, RoamFeedbackType.playError);
          _reportedCurrent = true;
        }

        // Mark completed once user has listened to >= 80% (or >= 90s when duration unknown)
        if (!_reportedCurrent) {
          final ratio = _trackedDurationSec > 0 ? _listenedSec / _trackedDurationSec : 0.0;
          if ((_trackedDurationSec > 0 && ratio >= 0.8) ||
              (_trackedDurationSec <= 0 && _listenedSec >= 90)) {
            _reportFeedback(current, RoamFeedbackType.complete);
            _reportedCurrent = true;
          }
        }
      }
    }

    // Check auto-replenish threshold
    if (snap.currentIndex >= 0) {
      final remaining = snap.queue.length - 1 - snap.currentIndex;
      if (remaining <= _kReplenishThreshold && !_replenishInFlight && !state.loading) {
        unawaited(_replenishQueue(snap));
      }
    }
  }

  void _flushCurrentTrackTelemetry() {
    final track = _trackedTrack;
    if (track == null || _reportedCurrent || state.sessionId == null) return;

    final ratio = _trackedDurationSec > 0 ? _listenedSec / _trackedDurationSec : 0.0;
    RoamFeedbackType event;
    if ((_trackedDurationSec > 0 && ratio >= 0.8) ||
        (_trackedDurationSec <= 0 && _listenedSec >= 90)) {
      event = RoamFeedbackType.complete;
    } else if (_listenedSec < 15 && (_trackedDurationSec <= 0 || ratio < 0.25)) {
      event = RoamFeedbackType.skipEarly;
    } else {
      event = RoamFeedbackType.skipMid;
    }

    _reportedCurrent = true;
    _reportFeedback(track, event);
  }

  void _reportFeedback(MusicTrack track, RoamFeedbackType event) {
    final sid = state.sessionId;
    if (sid == null) return;
    final services = ref.read(mobileServicesProvider);
    final res = services.roamEngine.feedback(
      sessionId: sid,
      track: track,
      event: event,
      tags: state.reasonByTrackId[track.id]?.tags,
    );
    if (res.shouldRefreshUpcoming) {
      unawaited(_refreshUpcomingAfterPivot());
    }
  }

  Future<void> _replenishQueue(PlayerSnapshot snap) async {
    final sid = state.sessionId;
    if (sid == null || _replenishInFlight) return;
    _replenishInFlight = true;
    state = state.copyWith(replenishing: true);

    try {
      final services = ref.read(mobileServicesProvider);
      final expectedContextId = snap.queueContextId;
      final excludeFps = snap.queue
          .map((t) => RoamNormalize.trackFingerprint(t.name, t.singer))
          .toList();
      final resp = await services.roamEngine.nextBatch(
        sessionId: sid,
        excludeFingerprints: excludeFps,
        batchSize: _kBatchSize,
      );
      if (resp.tracks.isEmpty) return;
      if (_disposed ||
          !services.audioHandler.snapshot.isRoamActive ||
          services.audioHandler.snapshot.queueContextId != expectedContextId ||
          state.sessionId != sid) {
        return;
      }

      final nextReasons = Map<String, RoamTrackReason>.from(state.reasonByTrackId);
      for (final item in resp.tracks) {
        nextReasons[item.track.id] = item.reason;
      }
      state = state.copyWith(
        reasonByTrackId: nextReasons,
        degraded: resp.degraded,
      );
      services.audioHandler.appendTracksToQueue(
        resp.tracks.map((item) => item.track).toList(),
        expectedContextId: expectedContextId,
      );
    } catch (_) {
    } finally {
      _replenishInFlight = false;
      state = state.copyWith(replenishing: false);
    }
  }

  Future<void> _refreshUpcomingAfterPivot() async {
    final sid = state.sessionId;
    if (sid == null || _replenishInFlight) return;
    _replenishInFlight = true;
    state = state.copyWith(replenishing: true);

    try {
      final services = ref.read(mobileServicesProvider);
      final snap = services.audioHandler.snapshot;
      if (!snap.isRoamActive) return;
      final expectedContextId = snap.queueContextId;

      final excludeFps = snap.queue
          .map((t) => RoamNormalize.trackFingerprint(t.name, t.singer))
          .toList();
      final resp = await services.roamEngine.nextBatch(
        sessionId: sid,
        excludeFingerprints: excludeFps,
        batchSize: _kBatchSize,
      );
      if (resp.tracks.isEmpty) return;
      if (_disposed ||
          !services.audioHandler.snapshot.isRoamActive ||
          services.audioHandler.snapshot.queueContextId != expectedContextId ||
          state.sessionId != sid) {
        return;
      }

      final nextReasons = Map<String, RoamTrackReason>.from(state.reasonByTrackId);
      for (final item in resp.tracks) {
        nextReasons[item.track.id] = item.reason;
      }
      services.audioHandler.replaceUpcomingQueue(
        resp.tracks.map((item) => item.track).toList(),
        expectedContextId: expectedContextId,
      );

      _noticeTimer?.cancel();
      state = state.copyWith(
        reasonByTrackId: nextReasons,
        pivotedNotice: '检测到连续切歌，已为你切换一批新口味',
      );
      _noticeTimer = Timer(const Duration(seconds: 5), () {
        state = state.copyWith(clearPivotedNotice: true);
      });
    } catch (_) {
    } finally {
      _replenishInFlight = false;
      state = state.copyWith(replenishing: false);
    }
  }

  void _resetTrackTelemetry() {
    _trackedTrackId = null;
    _trackedTrack = null;
    _listenedSec = 0;
    _lastPositionSec = 0;
    _trackedDurationSec = 0;
    _reportedCurrent = false;
  }
}

final roamControllerProvider =
    NotifierProvider<RoamController, RoamUiState>(RoamController.new);
