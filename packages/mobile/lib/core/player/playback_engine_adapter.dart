import 'dart:async';

import 'package:just_audio/just_audio.dart';

import '../models/music_models.dart';
import 'jamesdsp_player_bridge.dart';

/// Unified playback engine event emitted by both JamesDSP ExoPlayer and `just_audio`.
class NormalizedEngineEvent {
  const NormalizedEngineEvent({
    required this.playing,
    required this.processingState,
    required this.position,
    required this.bufferedPosition,
    required this.duration,
    this.sourceSeq = 0,
    this.errorMessage,
  });

  final bool playing;
  final EngineProcessingState processingState;
  final Duration position;
  final Duration bufferedPosition;
  final Duration duration;
  final int sourceSeq;
  final String? errorMessage;
}

/// Abstract playback backend hiding differences between native JamesDSP ExoPlayer
/// and the `just_audio` fallback player.
abstract class PlaybackEngineAdapter {
  Future<bool> init();
  Stream<NormalizedEngineEvent> get eventStream;
  bool get isPlaying;
  Duration get position;
  Future<void> setSource({
    required String url,
    required int sourceSeq,
    Duration? initialPosition,
  });
  Future<void> play();
  Future<void> pause();
  Future<void> seek(Duration position);
  Future<void> stop();
  Future<void> setVolume(double volume);
  Future<void> dispose();
}

({bool isFile, String pathOrUrl}) _resolveSourceLocation(String url) {
  final uri = Uri.tryParse(url);
  if (uri != null && uri.scheme == 'file') {
    return (isFile: true, pathOrUrl: uri.toFilePath());
  }
  if (uri != null && uri.hasScheme) {
    return (isFile: false, pathOrUrl: url);
  }
  if (url.startsWith('/')) {
    return (isFile: true, pathOrUrl: url);
  }
  return (isFile: false, pathOrUrl: url);
}

/// [PlaybackEngineAdapter] backed by native Android Media3 ExoPlayer + libjamesdsp JNI.
class JamesDspEngineAdapter implements PlaybackEngineAdapter {
  JamesDspEngineAdapter({JamesDspPlayerBridge? bridge})
      : _bridge = bridge ?? JamesDspPlayerBridge();

  final JamesDspPlayerBridge _bridge;
  final StreamController<NormalizedEngineEvent> _eventController =
      StreamController<NormalizedEngineEvent>.broadcast();
  StreamSubscription<JamesDspPlaybackEvent>? _sub;
  bool _disposed = false;

  /// Exposes the underlying bridge for `SoundEffectController.attachJamesDspBridge`.
  JamesDspPlayerBridge get bridge => _bridge;

  /// Losslessly converts a native [JamesDspPlaybackEvent] to a [NormalizedEngineEvent].
  static NormalizedEngineEvent normalizeEvent(JamesDspPlaybackEvent evt) {
    return NormalizedEngineEvent(
      playing: evt.playing,
      processingState: EngineProcessingState.fromWire(evt.processingState),
      position: evt.position,
      bufferedPosition: evt.bufferedPosition,
      duration: evt.duration,
      sourceSeq: evt.sourceSeq,
      errorMessage: evt.error,
    );
  }

  @override
  Future<bool> init() async {
    final ok = await _bridge.init();
    if (ok && _sub == null && !_disposed) {
      _sub = _bridge.eventStream.listen((evt) {
        if (!_eventController.isClosed) {
          _eventController.add(normalizeEvent(evt));
        }
      });
    }
    return ok;
  }

  @override
  Stream<NormalizedEngineEvent> get eventStream => _eventController.stream;

  @override
  bool get isPlaying => _bridge.lastEvent.playing;

  @override
  Duration get position => _bridge.lastEvent.position;

  @override
  Future<void> setSource({
    required String url,
    required int sourceSeq,
    Duration? initialPosition,
  }) async {
    final resolved = _resolveSourceLocation(url);
    await _bridge.setSource(
      resolved.pathOrUrl,
      isFile: resolved.isFile,
      sourceSeq: sourceSeq,
      initialPosition: initialPosition,
    );
  }

  @override
  Future<void> play() => _bridge.play();

  @override
  Future<void> pause() => _bridge.pause();

  @override
  Future<void> seek(Duration position) => _bridge.seek(position);

  @override
  Future<void> stop() => _bridge.stop();

  @override
  Future<void> setVolume(double volume) => _bridge.setVolume(volume);

  @override
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    await _sub?.cancel();
    _sub = null;
    _bridge.dispose();
    if (!_eventController.isClosed) {
      await _eventController.close();
    }
  }
}

/// [PlaybackEngineAdapter] backed by `just_audio`'s [AudioPlayer].
class JustAudioEngineAdapter implements PlaybackEngineAdapter {
  JustAudioEngineAdapter({AudioPlayer? player})
      : _player = player ?? AudioPlayer();

  final AudioPlayer _player;
  final StreamController<NormalizedEngineEvent> _eventController =
      StreamController<NormalizedEngineEvent>.broadcast();
  final List<StreamSubscription<dynamic>> _subs = [];

  bool _initialized = false;
  bool _disposed = false;
  bool _awaitingNewSource = false;
  bool _suppressPreSwitchCompleted = false;
  int _sourceSwapToken = 0;
  int _activeSourceSeq = 0;
  Duration _lastDuration = Duration.zero;
  NormalizedEngineEvent? _lastEvent;

  /// Exposes the underlying player for `SoundEffectController.attachFallbackPlayer`.
  AudioPlayer get player => _player;

  /// Converts a `just_audio` [ProcessingState] into the typed [EngineProcessingState].
  static EngineProcessingState mapJustAudioState(ProcessingState state) {
    return switch (state) {
      ProcessingState.idle => EngineProcessingState.idle,
      ProcessingState.loading => EngineProcessingState.loading,
      ProcessingState.buffering => EngineProcessingState.buffering,
      ProcessingState.ready => EngineProcessingState.ready,
      ProcessingState.completed => EngineProcessingState.completed,
    };
  }

  void _emitNormalized({
    required bool playing,
    required EngineProcessingState processingState,
    required Duration position,
    required Duration bufferedPosition,
    required Duration duration,
    String? errorMessage,
  }) {
    if (_disposed || _eventController.isClosed) return;
    if (_awaitingNewSource) return;
    if (_suppressPreSwitchCompleted) {
      if (processingState == EngineProcessingState.completed) return;
      _suppressPreSwitchCompleted = false;
    }
    final prev = _lastEvent;
    if (prev != null &&
        prev.playing == playing &&
        prev.processingState == processingState &&
        prev.position == position &&
        prev.bufferedPosition == bufferedPosition &&
        prev.duration == duration &&
        prev.sourceSeq == _activeSourceSeq &&
        prev.errorMessage == errorMessage) {
      return;
    }
    final next = NormalizedEngineEvent(
      playing: playing,
      processingState: processingState,
      position: position,
      bufferedPosition: bufferedPosition,
      duration: duration,
      sourceSeq: _activeSourceSeq,
      errorMessage: errorMessage,
    );
    _lastEvent = next;
    _eventController.add(next);
  }

  void _emitCurrent({
    bool? playing,
    ProcessingState? processingState,
    Duration? position,
    Duration? bufferedPosition,
    Duration? duration,
    String? errorMessage,
  }) {
    if (duration != null) {
      _lastDuration = duration;
    }
    _emitNormalized(
      playing: playing ?? _player.playing,
      processingState: mapJustAudioState(processingState ?? _player.processingState),
      position: position ?? _player.position,
      bufferedPosition: bufferedPosition ?? _player.bufferedPosition,
      duration: _lastDuration,
      errorMessage: errorMessage,
    );
  }

  @override
  Future<bool> init() async {
    if (_initialized || _disposed) return true;
    _initialized = true;
    if (_player.duration != null) {
      _lastDuration = _player.duration!;
    }

    _subs.add(
      _player.playbackEventStream.listen(
        (event) {
          _emitCurrent(duration: event.duration);
        },
        onError: (Object err, StackTrace _) {
          _emitCurrent(playing: false, errorMessage: err.toString());
        },
      ),
    );
    _subs.add(
      _player.playingStream.listen((playing) {
        _emitCurrent(playing: playing);
      }),
    );
    _subs.add(
      _player.positionStream.listen((pos) {
        _emitCurrent(position: pos);
      }),
    );
    _subs.add(
      _player.bufferedPositionStream.listen((buf) {
        _emitCurrent(bufferedPosition: buf);
      }),
    );
    _subs.add(
      _player.durationStream.listen((dur) {
        if (dur != null) {
          _emitCurrent(duration: dur);
        }
      }),
    );
    _subs.add(
      _player.processingStateStream.listen((state) {
        _emitCurrent(processingState: state);
      }),
    );
    return true;
  }

  @override
  Stream<NormalizedEngineEvent> get eventStream => _eventController.stream;

  @override
  bool get isPlaying => _player.playing;

  @override
  Duration get position => _player.position;

  @override
  Future<void> setSource({
    required String url,
    required int sourceSeq,
    Duration? initialPosition,
  }) async {
    final swapToken = ++_sourceSwapToken;
    _awaitingNewSource = true;
    _suppressPreSwitchCompleted = true;

    final resolved = _resolveSourceLocation(url);
    final AudioSource source = resolved.isFile
        ? AudioSource.file(resolved.pathOrUrl)
        : AudioSource.uri(Uri.parse(resolved.pathOrUrl));
    try {
      final resolvedDuration = await _player.setAudioSource(
        source,
        initialPosition: initialPosition,
      );
      if (_disposed || swapToken != _sourceSwapToken) return;
      _activeSourceSeq = sourceSeq;
      _lastDuration = resolvedDuration ?? _player.duration ?? Duration.zero;
      _lastEvent = null;
      _awaitingNewSource = false;
      _suppressPreSwitchCompleted = _player.processingState == ProcessingState.completed;
      if (!_suppressPreSwitchCompleted &&
          (_player.processingState != ProcessingState.idle || _lastDuration > Duration.zero)) {
        _emitCurrent();
      }
    } catch (_) {
      if (swapToken == _sourceSwapToken) {
        _awaitingNewSource = false;
        _suppressPreSwitchCompleted = false;
      }
      rethrow;
    }
  }

  @override
  Future<void> play() => _player.play();

  @override
  Future<void> pause() => _player.pause();

  @override
  Future<void> seek(Duration position) => _player.seek(position);

  @override
  Future<void> stop() => _player.stop();

  @override
  Future<void> setVolume(double volume) => _player.setVolume(volume.clamp(0.0, 1.0));

  @override
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    for (final sub in _subs) {
      await sub.cancel();
    }
    _subs.clear();
    await _player.dispose();
    if (!_eventController.isClosed) {
      await _eventController.close();
    }
  }
}
