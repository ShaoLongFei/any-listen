import 'dart:convert';
import 'dart:io';

import 'package:sqlite3/sqlite3.dart';

import '../models/music_models.dart';

/// Standalone offline SQLite database (WAL mode) for Any Listen Mobile.
/// Mirrors core tables from `packages/shared/app/modules/worker/dbService/tables.ts`.
class MobileDatabase {
  MobileDatabase._(this._db);

  final Database _db;
  static const int cacheTtlMs = 30 * 24 * 60 * 60 * 1000;

  /// Raw SQLite handle for transactional companion stores (e.g. `DownloadStore`).
  Database get rawDb => _db;

  static MobileDatabase open(String path) {
    if (path != ':memory:') {
      final parent = File(path).parent;
      if (!parent.existsSync()) {
        parent.createSync(recursive: true);
      }
    }
    final db = path == ':memory:' ? sqlite3.openInMemory() : sqlite3.open(path);
    if (path != ':memory:') {
      db.execute('PRAGMA journal_mode = WAL;');
    }
    db.execute('PRAGMA foreign_keys = ON;');
    final instance = MobileDatabase._(db);
    instance._initSchema();
    instance.pruneExpiredCache();
    return instance;
  }

  void _initSchema() {
    _db.execute('''
      CREATE TABLE IF NOT EXISTS metadata (
        field_name TEXT NOT NULL UNIQUE ON CONFLICT REPLACE,
        field_value TEXT
      );

      CREATE TABLE IF NOT EXISTS my_list (
        id TEXT NOT NULL PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        parent_id TEXT,
        meta TEXT NOT NULL,
        position INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS my_list_music_info (
        id TEXT NOT NULL,
        list_id TEXT NOT NULL,
        name TEXT NOT NULL,
        singer TEXT NOT NULL,
        interval TEXT,
        is_local INTEGER NOT NULL,
        meta TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE(id, list_id) ON CONFLICT REPLACE
      );
      CREATE INDEX IF NOT EXISTS idx_list_music_order ON my_list_music_info(list_id, position);

      CREATE TABLE IF NOT EXISTS play_list_music_info (
        item_id TEXT NOT NULL UNIQUE,
        position INTEGER NOT NULL,
        played INTEGER NOT NULL DEFAULT 0,
        play_later INTEGER NOT NULL DEFAULT 0,
        source INTEGER NOT NULL DEFAULT 0,
        id TEXT NOT NULL,
        list_id TEXT NOT NULL,
        name TEXT NOT NULL,
        singer TEXT NOT NULL,
        interval TEXT,
        is_local INTEGER NOT NULL,
        meta TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS lyric (
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        singer TEXT,
        interval TEXT,
        lyric TEXT NOT NULL,
        tlyric TEXT,
        rlyric TEXT,
        type TEXT NOT NULL,
        time INTEGER NOT NULL,
        UNIQUE(id, type) ON CONFLICT REPLACE
      );

      CREATE TABLE IF NOT EXISTS music_url (
        id TEXT NOT NULL UNIQUE ON CONFLICT REPLACE,
        url TEXT NOT NULL,
        time INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS source_scores (
        score_key TEXT NOT NULL PRIMARY KEY,
        stats_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_history (
        query TEXT NOT NULL PRIMARY KEY,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        time INTEGER NOT NULL,
        level TEXT NOT NULL,
        message TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_songlists (
        key TEXT NOT NULL PRIMARY KEY,
        id TEXT NOT NULL,
        source TEXT NOT NULL,
        name TEXT NOT NULL,
        author TEXT,
        img TEXT,
        play_count TEXT,
        desc TEXT,
        total INTEGER,
        saved_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dislike_list (
        fingerprint TEXT NOT NULL PRIMARY KEY,
        name TEXT,
        singer TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS catalog_snapshot (
        snap_key TEXT NOT NULL PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS downloaded_tracks (
        track_key          TEXT NOT NULL PRIMARY KEY,
        music_id           TEXT NOT NULL,
        source             TEXT NOT NULL,
        name               TEXT NOT NULL,
        singer             TEXT NOT NULL,
        album_name         TEXT,
        interval           TEXT,
        track_json         TEXT NOT NULL,
        is_single          INTEGER NOT NULL DEFAULT 0,
        requested_quality  TEXT NOT NULL,
        actual_quality     TEXT NOT NULL,
        audio_file_key     TEXT NOT NULL,
        audio_ext          TEXT NOT NULL,
        audio_size_bytes   INTEGER NOT NULL DEFAULT 0,
        cover_file_key     TEXT,
        cover_url          TEXT,
        has_lyric          INTEGER NOT NULL DEFAULT 0,
        single_added_at    INTEGER,
        downloaded_at      INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dl_tracks_single ON downloaded_tracks(is_single, single_added_at DESC);

      CREATE TABLE IF NOT EXISTS download_collections (
        collection_id      TEXT NOT NULL PRIMARY KEY,
        kind               TEXT NOT NULL,
        source_list_id     TEXT NOT NULL,
        source_platform    TEXT,
        name               TEXT NOT NULL,
        author             TEXT,
        description        TEXT,
        cover_file_key     TEXT,
        cover_url          TEXT,
        preferred_quality  TEXT NOT NULL,
        auto_sync          INTEGER NOT NULL DEFAULT 0,
        total_count        INTEGER NOT NULL DEFAULT 0,
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dl_collections_updated ON download_collections(updated_at DESC);

      CREATE TABLE IF NOT EXISTS download_collection_tracks (
        collection_id      TEXT NOT NULL,
        track_key          TEXT NOT NULL,
        position           INTEGER NOT NULL,
        track_json         TEXT NOT NULL,
        status             TEXT NOT NULL DEFAULT 'queued',
        added_at           INTEGER NOT NULL,
        PRIMARY KEY (collection_id, track_key),
        FOREIGN KEY (collection_id) REFERENCES download_collections(collection_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_dl_col_tracks_order ON download_collection_tracks(collection_id, position);
      CREATE INDEX IF NOT EXISTS idx_dl_col_tracks_ref   ON download_collection_tracks(track_key);

      CREATE TABLE IF NOT EXISTS download_tasks (
        task_id            TEXT NOT NULL PRIMARY KEY,
        track_key          TEXT NOT NULL UNIQUE,
        music_id           TEXT NOT NULL,
        source             TEXT NOT NULL,
        name               TEXT NOT NULL,
        singer             TEXT NOT NULL,
        track_json         TEXT NOT NULL,
        requested_quality  TEXT NOT NULL,
        target_single      INTEGER NOT NULL DEFAULT 0,
        target_collections TEXT NOT NULL DEFAULT '[]',
        status             TEXT NOT NULL,
        progress_bytes     INTEGER NOT NULL DEFAULT 0,
        total_bytes        INTEGER NOT NULL DEFAULT 0,
        error_message      TEXT,
        retry_count        INTEGER NOT NULL DEFAULT 0,
        allow_cellular     INTEGER NOT NULL DEFAULT 0,
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dl_tasks_status ON download_tasks(status, created_at ASC);

      CREATE TABLE IF NOT EXISTS roam_graph_cache (
        bucket TEXT NOT NULL,
        entry_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (bucket, entry_key)
      );
      CREATE INDEX IF NOT EXISTS idx_roam_graph_bucket_updated ON roam_graph_cache(bucket, updated_at DESC);

      CREATE TABLE IF NOT EXISTS track_source_preferences (
        fingerprint TEXT NOT NULL PRIMARY KEY,
        platform TEXT NOT NULL,
        music_id TEXT NOT NULL,
        name TEXT NOT NULL,
        singer TEXT NOT NULL,
        album_name TEXT NOT NULL DEFAULT '',
        interval TEXT,
        track_json TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_track_source_pref_updated ON track_source_preferences(updated_at DESC);
    ''');

    final now = DateTime.now().millisecondsSinceEpoch;
    final defaultMeta =
        '{"playCount":0,"playTime":0,"createTime":$now,"updateTime":0,"posTime":0}';
    _db.execute('''
      INSERT OR IGNORE INTO metadata (field_name, field_value) VALUES
        ('db_version', '6'),
        ('preferred_quality', '128k'),
        ('max_cache_mb', '10240'),
        ('loop_mode', 'listLoop'),
        ('download_wifi_only', 'false');
      INSERT OR IGNORE INTO my_list (id, name, type, parent_id, meta, position) VALUES
        ('default', '默认试听', 'default', NULL, '$defaultMeta', 0),
        ('love', '我的收藏', 'default', NULL, '$defaultMeta', 1),
        ('last_played', '最近播放', 'default', NULL, '$defaultMeta', 2);
    ''');

    // One-time v4 -> v5 migration: align legacy default 320k to desktop default 128k
    final currentVersion = int.tryParse(getSetting('db_version') ?? '0') ?? 0;
    if (currentVersion < 5) {
      if ((getSetting('preferred_quality') ?? '320k') == '320k') {
        setSetting('preferred_quality', '128k');
      }
      setSetting('db_version', '5');
    }

    // One-time v5 -> v6 migration: seed download_wifi_only and bump schema version
    if (currentVersion < 6) {
      _db.execute(
        "INSERT OR IGNORE INTO metadata (field_name, field_value) VALUES ('download_wifi_only', 'false')",
      );
      setSetting('db_version', '6');
    }
  }

  void pruneExpiredCache() {
    final now = DateTime.now().millisecondsSinceEpoch;
    final cutoff = now - cacheTtlMs;
    _db.execute('DELETE FROM music_url WHERE time < ?', [now - 30 * 60 * 1000]);
    _db.execute("DELETE FROM lyric WHERE type = 'raw' AND time < ?", [cutoff]);
    _db.execute('DELETE FROM catalog_snapshot WHERE updated_at < ?', [now - 24 * 60 * 60 * 1000]);
    pruneRoamGraphCache(
      nowMs: now,
      mappingTtlMs: 30 * 24 * 60 * 60 * 1000,
      graphTtlMs: 14 * 24 * 60 * 60 * 1000,
    );
  }

  // ---- Short-Lived Resolved Playable URL Cache (Tier-2 Light Pre-resolve) ----

  ({String url, String sourceId})? getCachedMusicUrl(
    String cacheKey, {
    int maxAgeMs = 10 * 60 * 1000,
  }) {
    final rows = _db.select(
      'SELECT url, time FROM music_url WHERE id = ? LIMIT 1',
      [cacheKey],
    );
    if (rows.isEmpty) return null;
    final ts = (rows.first['time'] as num?)?.toInt() ?? 0;
    if (DateTime.now().millisecondsSinceEpoch - ts > maxAgeMs) {
      deleteCachedMusicUrl(cacheKey);
      return null;
    }
    final raw = rows.first['url']?.toString() ?? '';
    if (raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map && decoded['url'] is String) {
        final u = (decoded['url'] as String).trim();
        if (u.startsWith('http://') || u.startsWith('https://')) {
          return (url: u, sourceId: decoded['source']?.toString() ?? 'url-cache');
        }
      }
    } catch (_) {
      if (raw.startsWith('http://') || raw.startsWith('https://')) {
        return (url: raw, sourceId: 'url-cache');
      }
    }
    return null;
  }

  void saveCachedMusicUrl(String cacheKey, String url, String sourceId) {
    _db.execute(
      'INSERT INTO music_url (id, url, time) VALUES (?, ?, ?)',
      [
        cacheKey,
        jsonEncode({'url': url, 'source': sourceId}),
        DateTime.now().millisecondsSinceEpoch,
      ],
    );
  }

  void deleteCachedMusicUrl(String cacheKey) {
    _db.execute('DELETE FROM music_url WHERE id = ?', [cacheKey]);
  }

  // ---- Persistent Catalog Snapshots (Stale-While-Revalidate for 0ms Warm Launch) ----

  String? getCatalogSnapshot(
    String key, {
    int maxAgeMs = 24 * 60 * 60 * 1000,
  }) {
    final rows = _db.select(
      'SELECT payload_json, updated_at FROM catalog_snapshot WHERE snap_key = ? LIMIT 1',
      [key],
    );
    if (rows.isEmpty) return null;
    final ts = (rows.first['updated_at'] as num?)?.toInt() ?? 0;
    if (DateTime.now().millisecondsSinceEpoch - ts > maxAgeMs) {
      return null;
    }
    return rows.first['payload_json']?.toString();
  }

  void saveCatalogSnapshot(String key, String payloadJson) {
    _db.execute(
      '''
      INSERT INTO catalog_snapshot (snap_key, payload_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(snap_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
      ''',
      [key, payloadJson, DateTime.now().millisecondsSinceEpoch],
    );
  }

  // ---- Metadata / Settings ----

  String? getSetting(String key) {
    final rows = _db.select(
      'SELECT field_value FROM metadata WHERE field_name = ?',
      [key],
    );
    if (rows.isEmpty) return null;
    return rows.first['field_value']?.toString();
  }

  void setSetting(String key, String value) {
    _db.execute(
      'INSERT INTO metadata (field_name, field_value) VALUES (?, ?)',
      [key, value],
    );
  }

  // ---- Playlists ----

  List<UserPlaylist> getPlaylists() {
    final rows = _db.select('''
      SELECT l.id, l.name, l.type, l.position,
             (SELECT COUNT(*) FROM my_list_music_info m WHERE m.list_id = l.id) AS track_count
      FROM my_list l
      ORDER BY l.position ASC, l.rowid ASC
    ''');
    return rows
        .map(
          (r) => UserPlaylist(
            id: r['id'].toString(),
            name: r['name'].toString(),
            type: r['type'].toString(),
            position: (r['position'] as num).toInt(),
            trackCount: (r['track_count'] as num).toInt(),
          ),
        )
        .toList();
  }

  UserPlaylist createPlaylist(String name) {
    final id = 'user_${DateTime.now().millisecondsSinceEpoch}';
    final maxPosRows = _db.select('SELECT COALESCE(MAX(position), 2) AS p FROM my_list');
    final nextPos = (maxPosRows.first['p'] as num).toInt() + 1;
    final now = DateTime.now().millisecondsSinceEpoch;
    _db.execute(
      'INSERT INTO my_list (id, name, type, parent_id, meta, position) VALUES (?, ?, ?, NULL, ?, ?)',
      [id, name.trim(), 'user', '{"createTime":$now}', nextPos],
    );
    return UserPlaylist(id: id, name: name.trim(), type: 'user', position: nextPos);
  }

  void renamePlaylist(String playlistId, String newName) {
    if (playlistId == 'default' || playlistId == 'love' || playlistId == 'last_played') {
      return;
    }
    _db.execute(
      'UPDATE my_list SET name = ? WHERE id = ?',
      [newName.trim(), playlistId],
    );
  }

  void deletePlaylist(String playlistId) {
    if (playlistId == 'default' || playlistId == 'love' || playlistId == 'last_played') {
      return;
    }
    _db.execute('DELETE FROM my_list_music_info WHERE list_id = ?', [playlistId]);
    _db.execute('DELETE FROM my_list WHERE id = ?', [playlistId]);
  }

  List<MusicTrack> getPlaylistTracks(String listId) {
    final rows = _db.select(
      'SELECT * FROM my_list_music_info WHERE list_id = ? AND is_local = 0 ORDER BY position ASC, rowid ASC',
      [listId],
    );
    return rows.map((r) => MusicTrack.fromDbRow(r)).toList();
  }

  bool isTrackInPlaylist(String listId, String trackId) {
    final rows = _db.select(
      'SELECT 1 FROM my_list_music_info WHERE list_id = ? AND id = ? LIMIT 1',
      [listId, trackId],
    );
    return rows.isNotEmpty;
  }

  void addTrackToPlaylist(String listId, MusicTrack track, {bool prepend = false}) {
    final posRows = _db.select(
      prepend
          ? 'SELECT COALESCE(MIN(position), 1) - 1 AS p FROM my_list_music_info WHERE list_id = ?'
          : 'SELECT COALESCE(MAX(position), -1) + 1 AS p FROM my_list_music_info WHERE list_id = ?',
      [listId],
    );
    final pos = (posRows.first['p'] as num).toInt();
    _db.execute(
      '''
      INSERT INTO my_list_music_info (id, list_id, name, singer, interval, is_local, meta, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ''',
      [
        track.id,
        listId,
        track.name,
        track.singer,
        track.interval,
        0,
        jsonEncode(track.toMetaMap()),
        pos,
      ],
    );
    if (listId == 'last_played') {
      // Keep recent history capped to 200 tracks
      _db.execute('''
        DELETE FROM my_list_music_info
        WHERE list_id = 'last_played'
          AND id NOT IN (
            SELECT id FROM my_list_music_info
            WHERE list_id = 'last_played'
            ORDER BY position ASC LIMIT 200
          )
      ''');
    }
  }

  void removeTrackFromPlaylist(String listId, String trackId) {
    _db.execute(
      'DELETE FROM my_list_music_info WHERE list_id = ? AND id = ?',
      [listId, trackId],
    );
  }

  void reorderPlaylistTracks(String listId, List<MusicTrack> orderedTracks) {
    _db.execute('BEGIN TRANSACTION');
    try {
      for (var i = 0; i < orderedTracks.length; i++) {
        _db.execute(
          'UPDATE my_list_music_info SET position = ? WHERE list_id = ? AND id = ?',
          [i, listId, orderedTracks[i].id],
        );
      }
      _db.execute('COMMIT');
    } catch (_) {
      _db.execute('ROLLBACK');
      rethrow;
    }
  }

  // ---- Play Queue ----

  List<MusicTrack> getPlayQueue() {
    final rows = _db.select(
      'SELECT * FROM play_list_music_info WHERE is_local = 0 ORDER BY position ASC',
    );
    return rows.map((r) => MusicTrack.fromDbRow(r)).toList();
  }

  void savePlayQueue(List<MusicTrack> queue, {int currentIndex = 0, int positionMs = 0}) {
    _db.execute('BEGIN TRANSACTION');
    try {
      _db.execute('DELETE FROM play_list_music_info');
      for (var i = 0; i < queue.length; i++) {
        final t = queue[i];
        _db.execute(
          '''
          INSERT INTO play_list_music_info
            (item_id, position, played, play_later, source, id, list_id, name, singer, interval, is_local, meta)
          VALUES (?, ?, 0, 0, 0, ?, 'queue', ?, ?, ?, ?, ?)
          ''',
          [
            'q_${i}_${t.id}',
            i,
            t.id,
            t.name,
            t.singer,
            t.interval,
            0,
            jsonEncode(t.toMetaMap()),
          ],
        );
      }
      setSetting('queue_current_index', currentIndex.toString());
      setSetting('queue_position_ms', positionMs.toString());
      _db.execute('COMMIT');
    } catch (_) {
      _db.execute('ROLLBACK');
      rethrow;
    }
  }

  // ---- Lyrics Cache ----

  LyricData? getCachedLyric(String trackId) {
    final rows = _db.select(
      "SELECT lyric, tlyric, rlyric FROM lyric WHERE id = ? ORDER BY CASE type WHEN 'edit' THEN 0 ELSE 1 END LIMIT 1",
      [trackId],
    );
    if (rows.isEmpty) return null;
    final lrc = rows.first['lyric']?.toString() ?? '';
    if (lrc.isEmpty) return null;
    final tlrc = rows.first['tlyric']?.toString();
    final rlrc = rows.first['rlyric']?.toString();
    return LyricData(
      lyric: lrc,
      tlyric: tlrc,
      rlyric: rlrc,
      lines: LyricData.parseLrc(lrc, tlrc),
    );
  }

  void saveCachedLyric(MusicTrack track, LyricData data, {String type = 'raw'}) {
    _db.execute(
      '''
      INSERT INTO lyric (id, name, singer, interval, lyric, tlyric, rlyric, type, time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ''',
      [
        track.id,
        track.name,
        track.singer,
        track.interval,
        data.lyric,
        data.tlyric,
        data.rlyric,
        type,
        DateTime.now().millisecondsSinceEpoch,
      ],
    );
  }

  /// Stores an offline lyric exempt from 30-day cache pruning (`type = 'downloaded'`).
  void saveDownloadedLyric(
    String trackId, {
    required String name,
    String? singer,
    String? interval,
    required String lyric,
    String? tlyric,
    String? rlyric,
  }) {
    _db.execute(
      '''
      INSERT INTO lyric (id, name, singer, interval, lyric, tlyric, rlyric, type, time)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'downloaded', ?)
      ''',
      [
        trackId,
        name,
        singer,
        interval,
        lyric,
        tlyric,
        rlyric,
        DateTime.now().millisecondsSinceEpoch,
      ],
    );
  }

  LyricData? getDownloadedLyric(String trackId) {
    final rows = _db.select(
      "SELECT lyric, tlyric, rlyric FROM lyric WHERE id = ? AND type = 'downloaded' LIMIT 1",
      [trackId],
    );
    if (rows.isEmpty) return null;
    final lrc = rows.first['lyric']?.toString() ?? '';
    if (lrc.isEmpty) return null;
    final tlrc = rows.first['tlyric']?.toString();
    final rlrc = rows.first['rlyric']?.toString();
    return LyricData(
      lyric: lrc,
      tlyric: tlrc,
      rlyric: rlrc,
      lines: LyricData.parseLrc(lrc, tlrc),
    );
  }

  void deleteDownloadedLyric(String trackId) {
    _db.execute(
      "DELETE FROM lyric WHERE id = ? AND type = 'downloaded'",
      [trackId],
    );
  }

  // ---- Source Scores ----

  Map<String, Map<String, dynamic>> loadAllSourceScores() {
    final rows = _db.select('SELECT score_key, stats_json FROM source_scores');
    final out = <String, Map<String, dynamic>>{};
    for (final r in rows) {
      try {
        out[r['score_key'].toString()] =
            Map<String, dynamic>.from(jsonDecode(r['stats_json'].toString()) as Map);
      } catch (_) {}
    }
    return out;
  }

  void saveSourceScore(String key, Map<String, dynamic> statsJson) {
    _db.execute(
      '''
      INSERT INTO source_scores (score_key, stats_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(score_key) DO UPDATE SET
        stats_json = excluded.stats_json,
        updated_at = excluded.updated_at
      ''',
      [key, jsonEncode(statsJson), DateTime.now().millisecondsSinceEpoch],
    );
  }

  // ---- Search History ----

  List<String> getSearchHistory({int limit = 20}) {
    final rows = _db.select(
      'SELECT query FROM search_history ORDER BY updated_at DESC LIMIT ?',
      [limit],
    );
    return rows.map((r) => r['query'].toString()).toList();
  }

  void addSearchHistory(String query) {
    final q = query.trim();
    if (q.isEmpty) return;
    _db.execute(
      '''
      INSERT INTO search_history (query, updated_at) VALUES (?, ?)
      ON CONFLICT(query) DO UPDATE SET updated_at = excluded.updated_at
      ''',
      [q, DateTime.now().millisecondsSinceEpoch],
    );
  }

  void clearSearchHistory() {
    _db.execute('DELETE FROM search_history');
  }

  // ---- Saved Platform Songlists ----

  static String _savedSonglistKey(String source, String id) => '$source::$id';

  List<SonglistSummary> getSavedSonglists() {
    final rows = _db.select(
      'SELECT * FROM saved_songlists ORDER BY saved_at DESC',
    );
    return rows
        .map(
          (r) => SonglistSummary(
            id: r['id'].toString(),
            source: r['source'].toString(),
            name: r['name'].toString(),
            author: r['author']?.toString(),
            img: r['img']?.toString(),
            playCount: r['play_count']?.toString(),
            desc: r['desc']?.toString(),
            total: r['total'] is num ? (r['total'] as num).toInt() : null,
          ),
        )
        .toList();
  }

  bool isSonglistSaved(String source, String id) {
    final rows = _db.select(
      'SELECT 1 FROM saved_songlists WHERE key = ? LIMIT 1',
      [_savedSonglistKey(source, id)],
    );
    return rows.isNotEmpty;
  }

  void saveSonglist(SonglistSummary item) {
    _db.execute(
      '''
      INSERT INTO saved_songlists (key, id, source, name, author, img, play_count, desc, total, saved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        name = excluded.name,
        author = excluded.author,
        img = excluded.img,
        play_count = excluded.play_count,
        desc = excluded.desc,
        total = excluded.total,
        saved_at = excluded.saved_at
      ''',
      [
        _savedSonglistKey(item.source, item.id),
        item.id,
        item.source,
        item.name,
        item.author,
        item.img,
        item.playCount,
        item.desc,
        item.total,
        DateTime.now().millisecondsSinceEpoch,
      ],
    );
  }

  void removeSavedSonglist(String source, String id) {
    _db.execute(
      'DELETE FROM saved_songlists WHERE key = ?',
      [_savedSonglistKey(source, id)],
    );
  }

  // ---- Dislike List (for Roam & playback filtering) ----

  void addDislike(String fingerprint, {String? name, String? singer}) {
    _db.execute(
      '''
      INSERT OR REPLACE INTO dislike_list (fingerprint, name, singer, created_at)
      VALUES (?, ?, ?, ?)
      ''',
      [fingerprint, name, singer, DateTime.now().millisecondsSinceEpoch],
    );
  }

  List<({String fingerprint, String? name, String? singer})> getDislikeList() {
    final rows = _db.select('SELECT fingerprint, name, singer FROM dislike_list');
    return rows
        .map(
          (r) => (
            fingerprint: r['fingerprint'].toString(),
            name: r['name']?.toString(),
            singer: r['singer']?.toString(),
          ),
        )
        .toList();
  }

  List<MusicTrack> getAllCustomPlaylistTracks({int limit = 300}) {
    final rows = _db.select(
      "SELECT * FROM my_list_music_info WHERE list_id != 'love' AND list_id != 'last_played' LIMIT ?",
      [limit],
    );
    return rows.map((r) => MusicTrack.fromDbRow(r)).toList();
  }

  // ---- Roam Graph Cache ----

  ({String payloadJson, int updatedAt})? getRoamGraphCacheEntry(
    String bucket,
    String entryKey,
  ) {
    final rows = _db.select(
      'SELECT payload_json, updated_at FROM roam_graph_cache WHERE bucket = ? AND entry_key = ? LIMIT 1',
      [bucket, entryKey],
    );
    if (rows.isEmpty) return null;
    return (
      payloadJson: rows.first['payload_json'].toString(),
      updatedAt: (rows.first['updated_at'] as num).toInt(),
    );
  }

  void putRoamGraphCacheEntry(
    String bucket,
    String entryKey,
    String payloadJson,
    int updatedAt, {
    required int maxEntries,
  }) {
    _db.execute(
      '''
      INSERT OR REPLACE INTO roam_graph_cache (bucket, entry_key, payload_json, updated_at)
      VALUES (?, ?, ?, ?)
      ''',
      [bucket, entryKey, payloadJson, updatedAt],
    );
    if (maxEntries >= 0) {
      final countRows = _db.select(
        'SELECT COUNT(*) AS c FROM roam_graph_cache WHERE bucket = ?',
        [bucket],
      );
      final count = (countRows.first['c'] as num).toInt();
      if (count > maxEntries) {
        _db.execute(
          '''
          DELETE FROM roam_graph_cache
          WHERE bucket = ?
            AND entry_key NOT IN (
              SELECT entry_key FROM roam_graph_cache
              WHERE bucket = ?
              ORDER BY updated_at DESC, entry_key DESC
              LIMIT ?
            )
          ''',
          [bucket, bucket, maxEntries],
        );
      }
    }
  }

  void deleteRoamGraphCacheEntry(String bucket, String entryKey) {
    _db.execute(
      'DELETE FROM roam_graph_cache WHERE bucket = ? AND entry_key = ?',
      [bucket, entryKey],
    );
  }

  void pruneRoamGraphCache({
    required int nowMs,
    required int mappingTtlMs,
    required int graphTtlMs,
  }) {
    _db.execute(
      "DELETE FROM roam_graph_cache WHERE bucket = 'wy_mapping' AND updated_at <= ?",
      [nowMs - mappingTtlMs],
    );
    _db.execute(
      "DELETE FROM roam_graph_cache WHERE bucket != 'wy_mapping' AND updated_at <= ?",
      [nowMs - graphTtlMs],
    );
  }

  // ---- Diagnostic Logs ----

  void appendLog(String level, String message) {
    _db.execute(
      'INSERT INTO app_logs (time, level, message) VALUES (?, ?, ?)',
      [DateTime.now().millisecondsSinceEpoch, level, message],
    );
    _db.execute('''
      DELETE FROM app_logs WHERE id NOT IN (
        SELECT id FROM app_logs ORDER BY id DESC LIMIT 400
      )
    ''');
  }

  List<Map<String, dynamic>> getRecentLogs({int limit = 150}) {
    final rows = _db.select(
      'SELECT time, level, message FROM app_logs ORDER BY id DESC LIMIT ?',
      [limit],
    );
    return rows
        .map((r) => {
              'time': (r['time'] as num).toInt(),
              'level': r['level'].toString(),
              'message': r['message'].toString(),
            })
        .toList();
  }

  void clearLogs() {
    _db.execute('DELETE FROM app_logs');
  }

  void close() {
    _db.close();
  }
}
