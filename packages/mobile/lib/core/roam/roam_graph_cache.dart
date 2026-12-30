import 'dart:convert';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';

class _CacheEntry<T> {
  const _CacheEntry(this.value, this.updatedAt);

  final T value;
  final int updatedAt;
}

/// Synchronous L1 (in-memory) + L2 (SQLite `roam_graph_cache`) persistent cache
/// for NetEase music-graph lookups. Mirrors bucket TTLs and capacities from
/// `packages/shared/app/modules/roam/graphCache.ts` without background timers.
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

  final Map<String, _CacheEntry<({String wySongId, String? wyArtistId})>> _wyMappingL1 = {};
  final Map<String, _CacheEntry<List<({String id, String name, int trackCount})>>>
      _simiPlaylistsL1 = {};
  final Map<String, _CacheEntry<({String id, String name, List<String> trackIds, List<String> tags})>>
      _playlistIdsL1 = {};
  final Map<String, _CacheEntry<List<MusicTrack>>> _simiSongsL1 = {};
  final Map<String, _CacheEntry<List<MusicTrack>>> _artistTopL1 = {};

  ({String wySongId, String? wyArtistId})? getWyMapping(String fingerprint) {
    return _get(
      bucket: _bucketWyMapping,
      key: fingerprint,
      l1: _wyMappingL1,
      ttlMs: mappingTtlMs,
      maxEntries: _wyMappingMaxEntries,
      decode: _decodeWyMapping,
    );
  }

  void setWyMapping(
    String fingerprint,
    ({String wySongId, String? wyArtistId}) value,
  ) {
    _set(
      bucket: _bucketWyMapping,
      key: fingerprint,
      value: value,
      l1: _wyMappingL1,
      maxEntries: _wyMappingMaxEntries,
      encode: (v) => {
        'wySongId': v.wySongId,
        if (v.wyArtistId != null) 'wyArtistId': v.wyArtistId,
      },
    );
  }

  List<({String id, String name, int trackCount})>? getSimiPlaylists(String wySongId) {
    final hit = _get(
      bucket: _bucketSimiPlaylists,
      key: wySongId,
      l1: _simiPlaylistsL1,
      ttlMs: graphTtlMs,
      maxEntries: _simiPlaylistsMaxEntries,
      decode: _decodeSimiPlaylists,
    );
    return hit == null ? null : List<({String id, String name, int trackCount})>.of(hit);
  }

  void setSimiPlaylists(
    String wySongId,
    List<({String id, String name, int trackCount})> value,
  ) {
    final copy = List<({String id, String name, int trackCount})>.of(value);
    _set(
      bucket: _bucketSimiPlaylists,
      key: wySongId,
      value: copy,
      l1: _simiPlaylistsL1,
      maxEntries: _simiPlaylistsMaxEntries,
      encode: (list) => list
          .map(
            (p) => {
              'id': p.id,
              'name': p.name,
              'trackCount': p.trackCount,
            },
          )
          .toList(),
    );
  }

  ({String id, String name, List<String> trackIds, List<String> tags})? getPlaylistTrackIds(
    String playlistId,
  ) {
    final hit = _get(
      bucket: _bucketPlaylistIds,
      key: playlistId,
      l1: _playlistIdsL1,
      ttlMs: graphTtlMs,
      maxEntries: _playlistIdsMaxEntries,
      decode: _decodePlaylistTrackIds,
    );
    if (hit == null) return null;
    return (
      id: hit.id,
      name: hit.name,
      trackIds: List<String>.of(hit.trackIds),
      tags: List<String>.of(hit.tags),
    );
  }

  void setPlaylistTrackIds(
    String playlistId,
    ({String id, String name, List<String> trackIds, List<String> tags}) value,
  ) {
    final copy = (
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
      encode: (v) => {
        'id': v.id,
        'name': v.name,
        'trackIds': v.trackIds,
        'tags': v.tags,
      },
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

  static ({String wySongId, String? wyArtistId})? _decodeWyMapping(Object? decoded) {
    if (decoded is! Map) return null;
    final wySongId = decoded['wySongId']?.toString() ?? '';
    if (wySongId.isEmpty) return null;
    final wyArtistIdRaw = decoded['wyArtistId']?.toString();
    return (
      wySongId: wySongId,
      wyArtistId: (wyArtistIdRaw != null && wyArtistIdRaw.isNotEmpty) ? wyArtistIdRaw : null,
    );
  }

  static List<({String id, String name, int trackCount})>? _decodeSimiPlaylists(Object? decoded) {
    if (decoded is! List) return null;
    final out = <({String id, String name, int trackCount})>[];
    for (final item in decoded) {
      if (item is! Map) return null;
      final id = item['id']?.toString() ?? '';
      if (id.isEmpty) return null;
      final rawTrackCount = item['trackCount'];
      out.add((
        id: id,
        name: item['name']?.toString() ?? '',
        trackCount: rawTrackCount is num ? rawTrackCount.toInt() : 0,
      ));
    }
    if (decoded.isNotEmpty && out.isEmpty) return null;
    return out;
  }

  static ({String id, String name, List<String> trackIds, List<String> tags})?
      _decodePlaylistTrackIds(Object? decoded) {
    if (decoded is! Map) return null;
    final id = decoded['id']?.toString() ?? '';
    final rawTrackIds = decoded['trackIds'];
    final rawTags = decoded['tags'];
    if (id.isEmpty || rawTrackIds is! List || rawTags is! List) return null;
    return (
      id: id,
      name: decoded['name']?.toString() ?? '',
      trackIds: rawTrackIds.map((e) => e.toString()).toList(),
      tags: rawTags.map((e) => e.toString()).toList(),
    );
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
