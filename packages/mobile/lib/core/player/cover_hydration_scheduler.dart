import 'dart:async';
import 'dart:collection';

import '../models/music_models.dart';
import '../utils/cover_url_utils.dart';

typedef CoverFetcher = Future<String?> Function(MusicTrack track);
typedef CoverResolvedCallback = void Function(String trackKey, String coverUrl);

/// Coalesced, bounded-concurrency cover hydrator for mobile track lists.
///
/// Mirrors Desktop's `CoverFetchScheduler` without timers (FakeAsync-safe):
/// - Deduplicates concurrent lookups for the same canonical `trackKey`.
/// - Caps in-flight fetches so rapid scrolling never floods QuickJS or network.
/// - Caches hits and misses in a bounded FIFO map (skipping cache writes while offline).
class CoverHydrationScheduler {
  CoverHydrationScheduler({
    required this.fetcher,
    this.maxConcurrency = 3,
    this.maxCacheEntries = 500,
    this.isOffline,
    this.onResolved,
  });

  final CoverFetcher fetcher;
  final int maxConcurrency;
  final int maxCacheEntries;
  final bool Function()? isOffline;
  final CoverResolvedCallback? onResolved;

  final LinkedHashMap<String, String?> _cache = LinkedHashMap<String, String?>();
  final Map<String, Completer<String?>> _inFlight = <String, Completer<String?>>{};
  final Queue<({String trackKey, MusicTrack track, Completer<String?> completer})> _queue =
      Queue<({String trackKey, MusicTrack track, Completer<String?> completer})>();

  int _activeCount = 0;
  bool _disposed = false;

  /// Returns a previously hydrated cover URL if cached in memory, or `null`.
  String? peek(String trackKey) => _cache[trackKey];

  /// Returns `true` if [trackKey] already has a cached result (hit or miss).
  bool hasCachedResult(String trackKey) => _cache.containsKey(trackKey);

  /// Resolves a cover URL for [track], coalescing duplicate in-flight requests.
  Future<String?> resolve(MusicTrack track) {
    final existing = CoverUrlUtils.normalizeUrl(track.picUrl);
    if (existing != null) return Future<String?>.value(existing);

    final key = track.trackKey;
    if (_cache.containsKey(key)) {
      return Future<String?>.value(_cache[key]);
    }
    if (_disposed || isOffline?.call() == true) {
      return Future<String?>.value(null);
    }

    final inflight = _inFlight[key];
    if (inflight != null) {
      return inflight.future;
    }

    final completer = Completer<String?>();
    _inFlight[key] = completer;
    _queue.add((trackKey: key, track: track, completer: completer));
    _pump();
    return completer.future;
  }

  void _pump() {
    while (!_disposed && _activeCount < maxConcurrency && _queue.isNotEmpty) {
      final job = _queue.removeFirst();
      if (isOffline?.call() == true) {
        _inFlight.remove(job.trackKey);
        if (!job.completer.isCompleted) {
          job.completer.complete(null);
        }
        continue;
      }

      _activeCount += 1;
      unawaited(_runJob(job));
    }
  }

  Future<void> _runJob(
    ({String trackKey, MusicTrack track, Completer<String?> completer}) job,
  ) async {
    String? resolved;
    try {
      final raw = await fetcher(job.track);
      resolved = CoverUrlUtils.normalizeUrl(raw);
    } catch (_) {
      resolved = null;
    } finally {
      _activeCount -= 1;
      _inFlight.remove(job.trackKey);
    }

    if (!_disposed) {
      if (resolved != null || isOffline?.call() != true) {
        _putCache(job.trackKey, resolved);
      }
      if (resolved != null) {
        try {
          onResolved?.call(job.trackKey, resolved);
        } catch (_) {}
      }
    }

    if (!job.completer.isCompleted) {
      job.completer.complete(resolved);
    }

    if (!_disposed) {
      _pump();
    }
  }

  void _putCache(String key, String? value) {
    _cache.remove(key);
    _cache[key] = value;
    while (_cache.length > maxCacheEntries) {
      _cache.remove(_cache.keys.first);
    }
  }

  void clear() {
    _cache.clear();
  }

  void dispose() {
    _disposed = true;
    while (_queue.isNotEmpty) {
      final job = _queue.removeFirst();
      _inFlight.remove(job.trackKey);
      if (!job.completer.isCompleted) {
        job.completer.complete(null);
      }
    }
    for (final completer in _inFlight.values) {
      if (!completer.isCompleted) {
        completer.complete(null);
      }
    }
    _inFlight.clear();
    _cache.clear();
  }
}
