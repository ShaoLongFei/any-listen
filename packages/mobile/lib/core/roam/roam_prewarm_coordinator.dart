import 'dart:async';

import '../models/music_models.dart';
import 'roam_models.dart';

/// Pure, framework-agnostic coordinator for background prewarming of an initial
/// 私人漫游 batch so tapping "开始漫游" starts instantly with prefetched audio.
class RoamPrewarmCoordinator {
  RoamPrewarmCoordinator({
    required this.startBatch,
    required this.prefetchTracks,
    required this.canPrewarm,
    this.ttl = const Duration(minutes: 15),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final Future<RoamBatchResponse> Function(RoamMode mode, List<String> coldTags)
      startBatch;
  final void Function(List<MusicTrack> tracks) prefetchTracks;
  final bool Function() canPrewarm;
  final Duration ttl;
  final DateTime Function() _now;

  Timer? _prewarmTimer;
  RoamBatchResponse? _prewarmedBatch;
  String? _prewarmedKey;
  DateTime? _prewarmedAt;
  bool _inFlight = false;
  bool _disposed = false;
  int _generation = 0;

  /// Canonical cache key for a mode + cold-start tag selection.
  String keyFor(RoamMode mode, List<String> coldTags) {
    final sorted = List<String>.from(coldTags)..sort();
    return '${mode.id}|${sorted.join(",")}';
  }

  /// Schedules a debounced background prewarm check after [delay].
  void schedule({
    Duration delay = const Duration(milliseconds: 400),
    required RoamMode Function() getMode,
    required List<String> Function() getColdTags,
  }) {
    if (_disposed) return;
    _prewarmTimer?.cancel();
    _prewarmTimer = Timer(delay, () {
      if (!_disposed) {
        unawaited(prewarmIfIdle(mode: getMode(), coldTags: getColdTags()));
      }
    });
  }

  /// Prewarms a Roam batch when idle and no fresh cached batch exists for the
  /// target key. Single-flight guarded; silently ignores background failures.
  Future<void> prewarmIfIdle({
    required RoamMode mode,
    required List<String> coldTags,
  }) async {
    if (_disposed || _inFlight || !canPrewarm()) return;

    final targetMode = mode == RoamMode.seed ? RoamMode.defaultMode : mode;
    final tags = List<String>.from(coldTags);
    final key = keyFor(targetMode, tags);
    if (_isCacheFreshFor(key)) {
      return;
    }

    _inFlight = true;
    final gen = _generation;
    try {
      final resp = await startBatch(targetMode, tags);
      if (_disposed || gen != _generation || resp.tracks.isEmpty) return;
      _prewarmedBatch = resp;
      _prewarmedKey = key;
      _prewarmedAt = _now();
      prefetchTracks(resp.tracks.map((e) => e.track).toList());
    } catch (_) {
      // Silent background prewarm
    } finally {
      _inFlight = false;
    }
  }

  /// Returns and clears the cached batch if it matches [mode] and [coldTags]
  /// and is still within [ttl]; otherwise returns `null`.
  RoamBatchResponse? consumeIfFresh({
    required RoamMode mode,
    required List<String> coldTags,
  }) {
    if (_disposed) return null;
    final key = keyFor(mode, coldTags);
    if (_isCacheFreshFor(key)) {
      final batch = _prewarmedBatch;
      _clearCache();
      return batch;
    }
    return null;
  }

  /// Clears any cached prewarm batch and invalidates any currently in-flight
  /// prewarm result so stale data cannot repopulate the cache.
  void invalidate() {
    _generation++;
    _clearCache();
  }

  /// Permanently disposes this coordinator, cancelling any pending timer,
  /// clearing cached state, and dropping any late in-flight results.
  void dispose() {
    _disposed = true;
    _generation++;
    _prewarmTimer?.cancel();
    _prewarmTimer = null;
    _clearCache();
  }

  bool _isCacheFreshFor(String key) {
    final cachedAt = _prewarmedAt;
    return _prewarmedBatch != null &&
        _prewarmedKey == key &&
        cachedAt != null &&
        _now().difference(cachedAt) < ttl;
  }

  void _clearCache() {
    _prewarmedBatch = null;
    _prewarmedKey = null;
    _prewarmedAt = null;
  }
}
