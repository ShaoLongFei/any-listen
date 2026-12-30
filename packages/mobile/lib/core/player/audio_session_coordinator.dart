import 'dart:async';

import 'package:audio_session/audio_session.dart';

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
  bool _resumeAfterTransientInterruption = false;
  bool _disposed = false;

  Future<void> init() async {
    try {
      final session = await AudioSession.instance;
      if (_disposed) return;
      await session.configure(const AudioSessionConfiguration.music());
      if (_disposed) return;

      _subs.add(
        session.interruptionEventStream.listen((event) {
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
        }),
      );
      _subs.add(
        session.becomingNoisyEventStream.listen((_) {
          if (!_disposed) _invoke(_onPause);
        }),
      );
    } catch (_) {
      // Safe fallback in unit tests without platform audio session plugin.
    }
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
