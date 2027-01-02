import 'dart:math' as math;

import '../storage/mobile_database.dart';

/// Tier-2 playback URL cache (in-memory FIFO + SQLite fallback) and
/// short-lived negative cache for recently unplayable tracks.
class PlayUrlCache {
  PlayUrlCache({
    required this.db,
    this.urlCacheTtlMs = defaultUrlCacheTtlMs,
    this.unplayableTtlMs = defaultUnplayableTtlMs,
    this.maxMemoryEntries = defaultMaxMemoryEntries,
    this.maxUnplayableEntries = defaultMaxUnplayableEntries,
    int Function()? nowMs,
  }) : _nowMs = nowMs ?? _defaultNowMs;

  static const int defaultUrlCacheTtlMs = 10 * 60 * 1000;
  static const int defaultUnplayableTtlMs = 5 * 60 * 1000;
  static const int defaultMaxMemoryEntries = 300;
  static const int defaultMaxUnplayableEntries = 300;

  static int _defaultNowMs() => DateTime.now().millisecondsSinceEpoch;

  final MobileDatabase db;
  final int urlCacheTtlMs;
  final int unplayableTtlMs;
  final int maxMemoryEntries;
  final int maxUnplayableEntries;
  final int Function() _nowMs;

  final Map<String, ({String url, String sourceName, int expiresAtMs})>
      _urlMemCache = {};
  final Map<String, int> _unplayableUntilMs = {};

  static String cacheKey(String trackId, String quality) => '$trackId::$quality';

  int get memoryEntryCount => _urlMemCache.length;
  int get unplayableEntryCount => _unplayableUntilMs.length;

  void _putMem(String key, String url, String sourceName, int expiresAtMs) {
    _urlMemCache[key] = (
      url: url,
      sourceName: sourceName,
      expiresAtMs: expiresAtMs,
    );
    while (_urlMemCache.length > maxMemoryEntries) {
      _urlMemCache.remove(_urlMemCache.keys.first);
    }
  }

  /// Looks up a cached direct playback URL in memory first, falling back to SQLite
  /// and repopulating memory on a persistent hit.
  ({String url, String sourceName})? getCachedUrl(
    String trackId,
    String quality,
  ) {
    final key = cacheKey(trackId, quality);
    final now = _nowMs();
    final mem = _urlMemCache[key];
    if (mem != null) {
      if (now < mem.expiresAtMs) {
        return (url: mem.url, sourceName: mem.sourceName);
      }
      _urlMemCache.remove(key);
    }
    final persisted = db.getCachedMusicUrl(
      key,
      maxAgeMs: urlCacheTtlMs,
      nowMs: now,
    );
    if (persisted != null) {
      final effectiveExpiresAt =
          math.min(persisted.expiresAtMs, now + urlCacheTtlMs);
      if (now >= effectiveExpiresAt) {
        db.deleteCachedMusicUrl(key);
        return null;
      }
      _putMem(key, persisted.url, persisted.sourceId, effectiveExpiresAt);
      return (url: persisted.url, sourceName: persisted.sourceId);
    }
    return null;
  }

  /// Stores a resolved direct playback URL in both the in-memory FIFO cache and SQLite.
  void saveCachedUrl(
    String trackId,
    String quality,
    String url,
    String sourceName,
  ) {
    final key = cacheKey(trackId, quality);
    final now = _nowMs();
    _putMem(key, url, sourceName, now + urlCacheTtlMs);
    db.saveCachedMusicUrl(
      key,
      url,
      sourceName,
      ttlMs: urlCacheTtlMs,
      nowMs: now,
    );
  }

  /// Removes a cached URL entry from both memory and SQLite.
  void evictCachedUrl(String trackId, String quality) {
    final key = cacheKey(trackId, quality);
    _urlMemCache.remove(key);
    db.deleteCachedMusicUrl(key);
  }

  bool hasCachedUrl(String trackId, String quality) =>
      getCachedUrl(trackId, quality) != null;

  /// Returns true if [trackId] recently exhausted all sources within [unplayableTtlMs].
  bool isRecentlyUnplayable(String trackId) {
    final until = _unplayableUntilMs[trackId];
    if (until == null) return false;
    if (_nowMs() >= until) {
      _unplayableUntilMs.remove(trackId);
      return false;
    }
    return true;
  }

  /// Marks [trackId] as recently unplayable using a FIFO-bounded map.
  void markUnplayable(String trackId) {
    _unplayableUntilMs[trackId] = _nowMs() + unplayableTtlMs;
    while (_unplayableUntilMs.length > maxUnplayableEntries) {
      _unplayableUntilMs.remove(_unplayableUntilMs.keys.first);
    }
  }

  /// Removes [trackId] from the negative unplayable cache.
  void clearUnplayable(String trackId) {
    _unplayableUntilMs.remove(trackId);
  }

  /// Clears only the in-memory URL cache (SQLite persistence and negative cache remain intact).
  void clearMemory() {
    _urlMemCache.clear();
  }
}
