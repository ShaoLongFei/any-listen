import 'dart:async';

import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart' show visibleForTesting;

/// Configures OS `AudioSession` focus, ducking, transient pause/resume, and
/// becoming-noisy (headphone unplug) handling for the mobile audio handler.
class AudioSessionCoordinator {
  AudioSessionCoordinator({
    required this._isPlaying,
    required this._onPause,
    required this._onPlay,
    required this._onSetVolume,
  });

  final bool Function() _isPlaying;
  final FutureOr<void> Function() _onPause;
  final FutureOr<void> Function() _onPlay;
  final void Function(double volume) _onSetVolume;

  final List<StreamSubscription<dynamic>> _subs = [];
  AudioSession? _session;
  bool _resumeAfterTransientInterruption = false;
  bool _disposed = false;

  Future<AudioSession?> _ensureSession() async {
    if (_disposed) return null;
    if (_session != null) return _session;
    try {
      final session = await AudioSession.instance;
      if (_disposed) return null;
      await session.configure(const AudioSessionConfiguration.music());
      if (_disposed) return null;
      _session = session;
      return session;
    } catch (_) {
      return null;
    }
  }

  Future<void> init() async {
    try {
      final session = await _ensureSession();
      if (session == null || _disposed) return;

      _subs.add(
        session.interruptionEventStream.listen(_handleInterruptionEvent),
      );
      _subs.add(
        session.becomingNoisyEventStream.listen((_) => _handleBecomingNoisy()),
      );
    } catch (_) {
      // Safe fallback in unit tests without platform audio session plugin.
    }
  }

  void _handleInterruptionEvent(AudioInterruptionEvent event) {
    if (_disposed) return;
    if (event.begin) {
      if (event.type == AudioInterruptionType.duck) {
        _onSetVolume(0.35);
      } else {
        _resumeAfterTransientInterruption = _isPlaying();
        _invoke(_onPause);
      }
      return;
    }
    switch (event.type) {
      case AudioInterruptionType.duck:
        _onSetVolume(1.0);
        break;
      case AudioInterruptionType.pause:
        if (_resumeAfterTransientInterruption) {
          _resumeAfterTransientInterruption = false;
          _invoke(_onPlay);
        }
        break;
      case AudioInterruptionType.unknown:
        _resumeAfterTransientInterruption = false;
        break;
    }
  }

  void _handleBecomingNoisy() {
    if (_disposed) return;
    _resumeAfterTransientInterruption = false;
    _invoke(_onPause);
  }

  @visibleForTesting
  bool get hasPendingInterruptionResumeForTest =>
      _resumeAfterTransientInterruption;

  @visibleForTesting
  void handleInterruptionEventForTest(AudioInterruptionEvent event) =>
      _handleInterruptionEvent(event);

  @visibleForTesting
  void handleBecomingNoisyForTest() => _handleBecomingNoisy();

  /// Requests OS audio focus and activates `ACTION_AUDIO_BECOMING_NOISY` on Android.
  /// Returns `true` when focus is granted or when running without a platform plugin.
  Future<bool> activate() async {
    if (_disposed) return false;
    try {
      final session = await _ensureSession();
      if (session == null) return true;
      return await session.setActive(true);
    } catch (_) {
      return true;
    }
  }

  /// Releases OS audio focus when playback stops or pause keep-alive expires.
  Future<void> deactivate() async {
    _resumeAfterTransientInterruption = false;
    try {
      await _session?.setActive(false);
    } catch (_) {}
  }

  /// Clears any pending transient-interruption resume flag on explicit user control.
  void clearPendingInterruptionResume() {
    _resumeAfterTransientInterruption = false;
  }

  void _invoke(FutureOr<void> Function() callback) {
    final result = callback();
    if (result is Future<void>) {
      unawaited(result);
    }
  }

  Future<void> dispose() async {
    _disposed = true;
    _resumeAfterTransientInterruption = false;
    for (final sub in _subs) {
      await sub.cancel();
    }
    _subs.clear();
  }
}
