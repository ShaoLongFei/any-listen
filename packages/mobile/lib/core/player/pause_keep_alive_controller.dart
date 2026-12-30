import 'dart:async';

/// Manages the paused foreground-service keep-alive timer and pending resume position.
class PauseKeepAliveController {
  PauseKeepAliveController({
    required this.duration,
    required this._onExpired,
  });

  final Duration duration;
  final FutureOr<void> Function() _onExpired;

  Timer? _timer;
  String? _pendingResumeTrackId;
  Duration _pendingResumePosition = Duration.zero;
  bool _disposed = false;

  bool get isActive => _timer?.isActive == true;
  String? get pendingResumeTrackId => _pendingResumeTrackId;
  Duration get pendingResumePosition => _pendingResumePosition;

  /// Arms (or resets) the keep-alive countdown. No-op when disposed or [duration] <= 0.
  void arm() {
    cancel();
    if (_disposed || duration <= Duration.zero) return;
    _timer = Timer(duration, () {
      _timer = null;
      if (_disposed) return;
      final res = _onExpired();
      if (res is Future<void>) {
        unawaited(res);
      }
    });
  }

  /// Cancels any active keep-alive countdown.
  void cancel() {
    _timer?.cancel();
    _timer = null;
  }

  /// Stores a pending resume position for [trackId], or clears state when empty/zero.
  void recordPendingResume(String? trackId, Duration position) {
    if (trackId == null || trackId.isEmpty || position <= Duration.zero) {
      clearPendingResume();
      return;
    }
    _pendingResumeTrackId = trackId;
    _pendingResumePosition = position;
  }

  /// Clears any stored pending resume track and position.
  void clearPendingResume() {
    _pendingResumeTrackId = null;
    _pendingResumePosition = Duration.zero;
  }

  /// Returns and clears the stored position once when [trackId] matches; otherwise [Duration.zero].
  Duration consumePendingResumeFor(String trackId) {
    if (_pendingResumeTrackId == trackId && _pendingResumePosition > Duration.zero) {
      final pos = _pendingResumePosition;
      clearPendingResume();
      return pos;
    }
    return Duration.zero;
  }

  /// Cancels the timer, clears pending resume state, and prevents future arming.
  void dispose() {
    _disposed = true;
    cancel();
    clearPendingResume();
  }
}
