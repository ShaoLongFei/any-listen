import 'dart:convert';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'roam_models.dart';

class _CacheEntry<T> {
  const _CacheEntry(this.value, this.updatedAt);

  final T value;
  final int updatedAt;
}

/// Synchronous L1 (in-memory) + L2 (SQLite `cache.sqlite` `roam_graph_cache`)
/// persistent cache for NetEase music-graph lookups using named DTOs.
class RoamGraphCache {
  RoamGraphCache({
    this.db,
    int Function()? nowMs,
  }) : _nowMs = nowMs ?? _defaultNowMs;

  static const int mappingTtlMs = 30 * 24 * 60 * 60 * 1000;
  static const int graphTtlMs = 14 * 24 * 60 * 60 * 1000;

  static const String _bucketWyMapping = 'wy_mapping';
  static const String _bucketSimiPlaylists = 'simi_playlists';
  static const String _bucketPlaylistIds = 'playlist_ids';
  static const String _bucketSimiSongs = 'simi_songs';
  static const String _bucketArtistTop = 'artist_top';

  static const int _wyMappingMaxEntries = 600;
  static const int _simiPlaylistsMaxEntries = 300;
  static const int _playlistIdsMaxEntries = 300;
  static const int _simiSongsMaxEntries = 300;
  static const int _artistTopMaxEntries = 200;

  static int _defaultNowMs() => DateTime.now().millisecondsSinceEpoch;

  final MobileDatabase? db;
  final int Function() _nowMs;

  final Map<String, _CacheEntry<WySongMapping>> _wyMappingL1 = {};
  final Map<String, _CacheEntry<List<WySimiPlaylist>>> _simiPlaylistsL1 = {};
  final Map<String, _CacheEntry<WyPlaylistTrackIndex>> _playlistIdsL1 = {};
  final Map<String, _CacheEntry<List<MusicTrack>>> _simiSongsL1 = {};
  final Map<String, _CacheEntry<List<MusicTrack>>> _artistTopL1 = {};

  WySongMapping? getWyMapping(String fingerprint) {
    return _get(
      bucket: _bucketWyMapping,
      key: fingerprint,
      l1: _wyMappingL1,
      ttlMs: mappingTtlMs,
      maxEntries: _wyMappingMaxEntries,
      decode: WySongMapping.fromJson,
    );
  }

  void setWyMapping(String fingerprint, WySongMapping value) {
    _set(
      bucket: _bucketWyMapping,
      key: fingerprint,
      value: value,
      l1: _wyMappingL1,
      maxEntries: _wyMappingMaxEntries,
      ttlMs: mappingTtlMs,
      encode: (v) => v.toJson(),
    );
  }

  List<WySimiPlaylist>? getSimiPlaylists(String wySongId) {
    final hit = _get(
      bucket: _bucketSimiPlaylists,
      key: wySongId,
      l1: _simiPlaylistsL1,
      ttlMs: graphTtlMs,
      maxEntries: _simiPlaylistsMaxEntries,
      decode: _decodeSimiPlaylists,
    );
    return hit == null ? null : List<WySimiPlaylist>.of(hit);
  }

  void setSimiPlaylists(String wySongId, List<WySimiPlaylist> value) {
    final copy = List<WySimiPlaylist>.of(value);
    _set(
      bucket: _bucketSimiPlaylists,
      key: wySongId,
      value: copy,
      l1: _simiPlaylistsL1,
      maxEntries: _simiPlaylistsMaxEntries,
      ttlMs: graphTtlMs,
      encode: (list) => list.map((p) => p.toJson()).toList(),
    );
  }

  WyPlaylistTrackIndex? getPlaylistTrackIds(String playlistId) {
    final hit = _get(
      bucket: _bucketPlaylistIds,
      key: playlistId,
      l1: _playlistIdsL1,
      ttlMs: graphTtlMs,
      maxEntries: _playlistIdsMaxEntries,
      decode: WyPlaylistTrackIndex.fromJson,
    );
    if (hit == null) return null;
    return WyPlaylistTrackIndex(
      id: hit.id,
      name: hit.name,
      trackIds: List<String>.of(hit.trackIds),
      tags: List<String>.of(hit.tags),
    );
  }

  void setPlaylistTrackIds(String playlistId, WyPlaylistTrackIndex value) {
    final copy = WyPlaylistTrackIndex(
      id: value.id,
      name: value.name,
      trackIds: List<String>.of(value.trackIds),
      tags: List<String>.of(value.tags),
    );
    _set(
      bucket: _bucketPlaylistIds,
      key: playlistId,
      value: copy,
      l1: _playlistIdsL1,
      maxEntries: _playlistIdsMaxEntries,
      ttlMs: graphTtlMs,
      encode: (v) => v.toJson(),
    );
  }

  List<MusicTrack>? getSimiSongs(String wySongId) {
    final hit = _get(
      bucket: _bucketSimiSongs,
      key: wySongId,
      l1: _simiSongsL1,
      ttlMs: graphTtlMs,
      maxEntries: _simiSongsMaxEntries,
      decode: _decodeTrackList,
    );
    return hit == null ? null : List<MusicTrack>.of(hit);
  }

  void setSimiSongs(String wySongId, List<MusicTrack> tracks) {
    final copy = List<MusicTrack>.of(tracks);
    _set(
      bucket: _bucketSimiSongs,
      key: wySongId,
      value: copy,
      l1: _simiSongsL1,
      maxEntries: _simiSongsMaxEntries,
      ttlMs: graphTtlMs,
      encode: (list) => list.map((t) => t.toJson()).toList(),
    );
  }

  List<MusicTrack>? getArtistTop(String wyArtistId) {
    final hit = _get(
      bucket: _bucketArtistTop,
      key: wyArtistId,
      l1: _artistTopL1,
      ttlMs: graphTtlMs,
      maxEntries: _artistTopMaxEntries,
      decode: _decodeTrackList,
    );
    return hit == null ? null : List<MusicTrack>.of(hit);
  }

  void setArtistTop(String wyArtistId, List<MusicTrack> tracks) {
    final copy = List<MusicTrack>.of(tracks);
    _set(
      bucket: _bucketArtistTop,
      key: wyArtistId,
      value: copy,
      l1: _artistTopL1,
      maxEntries: _artistTopMaxEntries,
      ttlMs: graphTtlMs,
      encode: (list) => list.map((t) => t.toJson()).toList(),
    );
  }

  T? _get<T>({
    required String bucket,
    required String key,
    required Map<String, _CacheEntry<T>> l1,
    required int ttlMs,
    required int maxEntries,
    required T? Function(Object? decoded) decode,
  }) {
    final now = _nowMs();
    final mem = l1[key];
    if (mem != null) {
      if (now - mem.updatedAt >= ttlMs) {
        l1.remove(key);
        db?.deleteRoamGraphCacheEntry(bucket, key);
        return null;
      }
      return mem.value;
    }

    final database = db;
    if (database == null) return null;

    final row = database.getRoamGraphCacheEntry(bucket, key);
    if (row == null) return null;
    if (now - row.updatedAt >= ttlMs) {
      database.deleteRoamGraphCacheEntry(bucket, key);
      return null;
    }

    try {
      final decoded = jsonDecode(row.payloadJson);
      final value = decode(decoded);
      if (value == null) {
        database.deleteRoamGraphCacheEntry(bucket, key);
        return null;
      }
      l1[key] = _CacheEntry<T>(value, row.updatedAt);
      _pruneL1(l1, maxEntries);
      return value;
    } catch (_) {
      database.deleteRoamGraphCacheEntry(bucket, key);
      return null;
    }
  }

  void _set<T>({
    required String bucket,
    required String key,
    required T value,
    required Map<String, _CacheEntry<T>> l1,
    required int maxEntries,
    required int ttlMs,
    required Object Function(T value) encode,
  }) {
    final now = _nowMs();
    l1[key] = _CacheEntry<T>(value, now);
    _pruneL1(l1, maxEntries);
    db?.putRoamGraphCacheEntry(
      bucket,
      key,
      jsonEncode(encode(value)),
      now,
      maxEntries: maxEntries,
      expiresAt: now + ttlMs,
    );
  }

  void _pruneL1<T>(Map<String, _CacheEntry<T>> map, int maxEntries) {
    if (map.length <= maxEntries) return;
    final entries = map.entries.toList()
      ..sort((a, b) {
        final tsCmp = b.value.updatedAt.compareTo(a.value.updatedAt);
        if (tsCmp != 0) return tsCmp;
        return b.key.compareTo(a.key);
      });
    map
      ..clear()
      ..addEntries(entries.take(maxEntries));
  }

  static List<WySimiPlaylist>? _decodeSimiPlaylists(Object? decoded) {
    if (decoded is! List) return null;
    final out = <WySimiPlaylist>[];
    for (final item in decoded) {
      final parsed = WySimiPlaylist.fromJson(item);
      if (parsed == null) return null;
      out.add(parsed);
    }
    if (decoded.isNotEmpty && out.isEmpty) return null;
    return out;
  }

  static List<MusicTrack>? _decodeTrackList(Object? decoded) {
    if (decoded is! List) return null;
    final out = <MusicTrack>[];
    for (final item in decoded) {
      if (item is! Map) return null;
      final track = MusicTrack.fromCatalogJson(Map<String, dynamic>.from(item), 'wy');
      if (track.id.isEmpty || track.musicId.isEmpty || track.name.isEmpty) return null;
      out.add(track);
    }
    if (decoded.isNotEmpty && out.isEmpty) return null;
    return out;
  }
}
