import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';

class JamesDspPlaybackEvent {
  const JamesDspPlaybackEvent({
    required this.playing,
    required this.processingState,
    required this.position,
    required this.bufferedPosition,
    required this.duration,
    this.sourceSeq = 0,
    this.error,
  });

  final bool playing;
  /// idle | buffering | ready | completed
  final String processingState;
  final Duration position;
  final Duration bufferedPosition;
  final Duration duration;
  final int sourceSeq;
  final String? error;
}

/// Dart client for Android's native [JamesDspExoPlayer] (Media3 ExoPlayer + libjamesdsp JNI AudioProcessor).
class JamesDspPlayerBridge {
  static const MethodChannel _method = MethodChannel('app.koda.android/jdsp_player');
  static const EventChannel _events = EventChannel('app.koda.android/jdsp_player_events');

  final StreamController<JamesDspPlaybackEvent> _eventController =
      StreamController<JamesDspPlaybackEvent>.broadcast();
  StreamSubscription<dynamic>? _nativeSub;
  bool _available = false;
  bool _initialized = false;

  JamesDspPlaybackEvent _lastEvent = const JamesDspPlaybackEvent(
    playing: false,
    processingState: 'idle',
    position: Duration.zero,
    bufferedPosition: Duration.zero,
    duration: Duration.zero,
  );

  bool get isAvailable => _available;
  JamesDspPlaybackEvent get lastEvent => _lastEvent;
  Stream<JamesDspPlaybackEvent> get eventStream => _eventController.stream;

  Future<bool> init() async {
    if (_initialized) return _available;
    _initialized = true;
    if (!Platform.isAndroid) {
      _available = false;
      return false;
    }
    try {
      final ok = await _method.invokeMethod<bool>('isAvailable');
      _available = ok == true;
      if (_available) {
        _nativeSub = _events.receiveBroadcastStream().listen((raw) {
          if (raw is! Map) return;
          final evt = JamesDspPlaybackEvent(
            playing: raw['playing'] == true,
            processingState: raw['processingState']?.toString() ?? 'idle',
            position: Duration(milliseconds: (raw['positionMs'] as num?)?.toInt() ?? 0),
            bufferedPosition: Duration(milliseconds: (raw['bufferedMs'] as num?)?.toInt() ?? 0),
            duration: Duration(milliseconds: (raw['durationMs'] as num?)?.toInt() ?? 0),
            sourceSeq: (raw['sourceSeq'] as num?)?.toInt() ?? 0,
            error: raw['error']?.toString(),
          );
          _lastEvent = evt;
          if (!_eventController.isClosed) {
            _eventController.add(evt);
          }
        }, onError: (_) {});
      }
    } catch (_) {
      _available = false;
    }
    return _available;
  }

  Future<void> setSource(
    String uri, {
    required bool isFile,
    int sourceSeq = 0,
    Duration? initialPosition,
  }) async {
    final initialPosMs = initialPosition != null && initialPosition > Duration.zero
        ? initialPosition.inMilliseconds
        : 0;
    await _method.invokeMethod('setSource', {
      'uri': uri,
      'isFile': isFile,
      if (sourceSeq > 0) 'sourceSeq': sourceSeq,
      if (initialPosMs > 0) 'initialPositionMs': initialPosMs,
    });
  }

  Future<void> play() async {
    await _method.invokeMethod('play');
  }

  Future<void> pause() async {
    await _method.invokeMethod('pause');
  }

  Future<void> stop() async {
    await _method.invokeMethod('stop');
  }

  Future<void> seek(Duration position) async {
    await _method.invokeMethod('seek', {'positionMs': position.inMilliseconds});
  }

  Future<void> setVolume(double volume) async {
    await _method.invokeMethod('setVolume', {'volume': volume.clamp(0.0, 1.0)});
  }

  Future<void> setSpeedAndPitch(double speed, double pitch) async {
    await _method.invokeMethod('setSpeedAndPitch', {
      'speed': speed.clamp(0.5, 2.0),
      'pitch': pitch.clamp(0.5, 1.5),
    });
  }

  Future<void> applyDsp(Map<String, dynamic> config) async {
    await _method.invokeMethod('applyDsp', config);
  }

  Future<int> loadIr(List<double> samples, int channels, int frames) async {
    final res = await _method.invokeMethod<int>('loadIr', {
      'samples': samples,
      'channels': channels,
      'frames': frames,
    });
    return res ?? -1;
  }

  void dispose() {
    _nativeSub?.cancel();
    _eventController.close();
  }
}
