import '../models/music_models.dart';
import '../player/player_snapshot.dart';
import 'roam_models.dart';

/// A telemetry feedback event emitted by [RoamTelemetryTracker].
class RoamTelemetryEvent {
  const RoamTelemetryEvent({
    required this.track,
    required this.event,
  });

  final MusicTrack track;
  final RoamFeedbackType event;
}

/// Pure, framework-agnostic tracker for per-track listening duration and
/// play-error telemetry during an active 私人漫游 session.
class RoamTelemetryTracker {
  String? _trackedTrackId;
  MusicTrack? _trackedTrack;
  double _listenedSec = 0;
  double _lastPositionSec = 0;
  double _trackedDurationSec = 0;
  bool _reportedCurrent = false;

  /// Processes a player state snapshot and returns any feedback events ready to
  /// be reported (e.g. flushing a previous track on switch, `playError`, or
  /// `complete`).
  List<RoamTelemetryEvent> onSnapshot(
    PlayerSnapshot snap, {
    required bool hasActiveSession,
  }) {
    if (!snap.isRoamActive || !hasActiveSession) {
      reset();
      return const [];
    }

    final events = <RoamTelemetryEvent>[];
    final current = snap.currentTrack;
    if (current != null) {
      if (_trackedTrackId != current.id) {
        final flushed = flushCurrent();
        if (flushed != null) {
          events.add(flushed);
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
        if (!_reportedCurrent && snap.resolveStatus.stage == ResolveStage.error) {
          events.add(
            RoamTelemetryEvent(track: current, event: RoamFeedbackType.playError),
          );
          _reportedCurrent = true;
        }

        // Mark completed once user has listened to >= 80% (or >= 90s when duration unknown)
        if (!_reportedCurrent) {
          final ratio =
              _trackedDurationSec > 0 ? _listenedSec / _trackedDurationSec : 0.0;
          if ((_trackedDurationSec > 0 && ratio >= 0.8) ||
              (_trackedDurationSec <= 0 && _listenedSec >= 90)) {
            events.add(
              RoamTelemetryEvent(track: current, event: RoamFeedbackType.complete),
            );
            _reportedCurrent = true;
          }
        }
      }
    }

    return events;
  }

  /// Flushes the currently tracked unreported track as `complete`, `skipEarly`,
  /// or `skipMid`, marking it reported so subsequent calls do not double-report.
  RoamTelemetryEvent? flushCurrent() {
    final track = _trackedTrack;
    if (track == null || _reportedCurrent) return null;

    final ratio =
        _trackedDurationSec > 0 ? _listenedSec / _trackedDurationSec : 0.0;
    final RoamFeedbackType event;
    if ((_trackedDurationSec > 0 && ratio >= 0.8) ||
        (_trackedDurationSec <= 0 && _listenedSec >= 90)) {
      event = RoamFeedbackType.complete;
    } else if (_listenedSec < 15 &&
        (_trackedDurationSec <= 0 || ratio < 0.25)) {
      event = RoamFeedbackType.skipEarly;
    } else {
      event = RoamFeedbackType.skipMid;
    }

    _reportedCurrent = true;
    return RoamTelemetryEvent(track: track, event: event);
  }

  /// Marks the currently tracked track as already reported (e.g. after explicit
  /// like or dislike) to prevent double-reporting on flush or track switch.
  void markReported() {
    _reportedCurrent = true;
  }

  /// Clears all per-track telemetry state.
  void reset() {
    _trackedTrackId = null;
    _trackedTrack = null;
    _listenedSec = 0;
    _lastPositionSec = 0;
    _trackedDurationSec = 0;
    _reportedCurrent = false;
  }
}
