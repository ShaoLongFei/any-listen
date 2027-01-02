import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

import '../contracts/generated_constants.dart';
import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';
import '../utils/cover_url_utils.dart';

/// Persisted queue item row from `app.sqlite` `queue_items` joined with `tracks`.
@immutable
class PersistedQueueItem {
  const PersistedQueueItem({
    required this.itemId,
    required this.bucket,
    required this.position,
    required this.track,
    required this.addedAt,
    this.originKind,
    this.originId,
  });

  final String itemId;
  final QueueBucket bucket;
  final double position;
  final MusicTrack track;
  final QueueOriginKind? originKind;
  final String? originId;
  final int addedAt;
}

/// Persisted singleton player state row from `app.sqlite` `player_state`.
@immutable
class PersistedPlayerState {
  const PersistedPlayerState({
    this.currentItemId,
    this.currentTrackKey,
    this.queueContextId,
    this.originKind,
    this.originId,
    this.loopMode = PlaybackLoopMode.listLoop,
    this.shuffleOrder = const <String>[],
    this.positionMs = 0,
    this.durationMs = 0,
    this.updatedAt = 0,
  });

  final String? currentItemId;
  final String? currentTrackKey;
  final String? queueContextId;
  final QueueOriginKind? originKind;
  final String? originId;
  final PlaybackLoopMode loopMode;
  final List<String> shuffleOrder;
  final int positionMs;
  final int durationMs;
  final int updatedAt;
}

/// Persisted audio cache metadata row from `cache.sqlite` `audio_cache_entries`.
@immutable
class AudioCacheEntryRow {
  const AudioCacheEntryRow({
    required this.cacheKey,
    required this.ext,
    required this.contentType,
    required this.filePath,
    required this.sizeBytes,
    required this.status,
    required this.lastAccessAt,
    required this.createdAt,
    this.trackKey,
    this.platform,
    this.quality,
  });

  final String cacheKey;
  final String? trackKey;
  final String? platform;
  final String? quality;
  final String ext;
  final String contentType;
  final String filePath;
  final int sizeBytes;
  final String status;
  final int lastAccessAt;
  final int createdAt;
}

/// Greenfield Dual SQLite v1 persistence layer for Koda Mobile.
///
/// Mirrors `packages/shared/contracts/schema-v1.md` (`PRAGMA user_version = 1`):
/// - `app.sqlite` (`appDb` / `rawDb`): durable user & domain state (tracks,
///   playlists, queue, player_state, user_lyrics, offline downloads, roam
///   events/weights/recent, dislike_rules, saved_songlists, search_history, app_kv).
/// - `cache.sqlite` (`cacheDb`): ephemeral rebuildable caches (audio_cache_entries,
///   cached_lyrics, music_url_cache, source_scores, catalog_snapshots,
///   roam_graph_cache, app_logs).
class MobileDatabase {
  MobileDatabase._(this._appDb, this._cacheDb);

  final Database _appDb;
  final Database _cacheDb;

  static const int schemaVersion = ContractConstants.dbSchemaVersion;
  static const int cacheTtlMs = 30 * 24 * 60 * 60 * 1000;
  static const double sparsePositionStep = 1024.0;
  static const double sparsePositionRebalanceThreshold = 1e-6;
  static const int logPruneBatchThreshold = 50;
  static const int maxRetainedLogs = 400;

  int _logWritesSincePrune = 0;
  int _playlistIdSeq = 0;

  /// Durable application SQLite handle (`app.sqlite`).
  Database get rawDb => _appDb;
  Database get appDb => _appDb;

  /// Ephemeral cache SQLite handle (`cache.sqlite`).
  Database get cacheDb => _cacheDb;

  static void _deleteSqliteFiles(String filePath) {
    for (final suffix in const ['', '-wal', '-shm']) {
      try {
        final f = File('$filePath$suffix');
        if (f.existsSync()) f.deleteSync();
      } catch (_) {}
    }
  }

  static void _backupSqliteFile(String filePath) {
    try {
      final f = File(filePath);
      if (f.existsSync() && f.lengthSync() > 0) {
        f.copySync('$filePath.bak');
      }
    } catch (_) {}
  }

  static ({bool ok, int userVersion}) _checkSqliteIntegrity(Database db) {
    final qcRows = db.select('PRAGMA quick_check(1);');
    final qcVal = qcRows.isNotEmpty
        ? qcRows.first.values.first?.toString().trim().toLowerCase()
        : null;
    final ok = qcVal == 'ok';
    final uvRows = db.select('PRAGMA user_version;');
    final uv = uvRows.isNotEmpty
        ? ((uvRows.first.values.first as num?)?.toInt() ?? 0)
        : 0;
    return (ok: ok, userVersion: uv);
  }

  static bool _hasNonSystemTables(Database db) {
    return db
        .select(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1",
        )
        .isNotEmpty;
  }

  static Database _openAppDatabase(String appPath) {
    final appFile = File(appPath);
    if (!appFile.parent.existsSync()) {
      appFile.parent.createSync(recursive: true);
    }
    final existed = appFile.existsSync() && appFile.lengthSync() > 0;
    Database? db;
    try {
      db = sqlite3.open(appPath);
      if (existed) {
        final check = _checkSqliteIntegrity(db);
        final versionMismatch =
            (check.userVersion != 0 && check.userVersion != schemaVersion) ||
            (check.userVersion == 0 && _hasNonSystemTables(db));
        if (!check.ok || versionMismatch) {
          db.close();
          db = null;
          _backupSqliteFile(appPath);
          _deleteSqliteFiles(appPath);
          db = sqlite3.open(appPath);
        }
      }
      _configurePragmas(db, isMemory: false);
      return db;
    } catch (_) {
      try {
        db?.close();
      } catch (_) {}
      _backupSqliteFile(appPath);
      _deleteSqliteFiles(appPath);
      final fresh = sqlite3.open(appPath);
      _configurePragmas(fresh, isMemory: false);
      return fresh;
    }
  }

  static Database _openCacheDatabase(String resolvedCachePath) {
    final cacheFile = File(resolvedCachePath);
    if (!cacheFile.parent.existsSync()) {
      cacheFile.parent.createSync(recursive: true);
    }
    final existed = cacheFile.existsSync() && cacheFile.lengthSync() > 0;
    Database? db;
    try {
      db = sqlite3.open(resolvedCachePath);
      if (existed) {
        final check = _checkSqliteIntegrity(db);
        final versionMismatch =
            (check.userVersion != 0 && check.userVersion != schemaVersion) ||
            (check.userVersion == 0 && _hasNonSystemTables(db));
        if (!check.ok || versionMismatch) {
          db.close();
          db = null;
          _deleteSqliteFiles(resolvedCachePath);
          db = sqlite3.open(resolvedCachePath);
        }
      }
      _configurePragmas(db, isMemory: false);
      return db;
    } catch (_) {
      try {
        db?.close();
      } catch (_) {}
      _deleteSqliteFiles(resolvedCachePath);
      final fresh = sqlite3.open(resolvedCachePath);
      _configurePragmas(fresh, isMemory: false);
      return fresh;
    }
  }

  /// Opens the greenfield dual SQLite pair with integrity & schema version guards.
  ///
  /// When [path] is `':memory:'`, both `app.sqlite` and `cache.sqlite` open in
  /// memory. When [cachePath] is omitted for a file path, a sibling
  /// `<stem>_cache.sqlite` is opened alongside [path].
  ///
  /// Self-healing guardrails (per `schema-v1.md` §1.1):
  /// - `cache.sqlite`: any corruption, I/O error, or `user_version != schemaVersion`
  ///   deletes `cachePath` + `-wal` + `-shm` and rebuilds a clean v1 cache DB.
  /// - `app.sqlite`: any corruption or incompatible `user_version` copies a
  ///   `<path>.bak` safety backup, removes `path` + `-wal` + `-shm`, and
  ///   rebuilds a clean v1 DB so cold start never crashes.
  static MobileDatabase open(String path, {String? cachePath}) {
    final bool isMemory = path == ':memory:';
    final Database appDb;
    Database cacheDb;
    String? resolvedCachePath;

    if (isMemory) {
      appDb = sqlite3.openInMemory();
      cacheDb = sqlite3.openInMemory();
      _configurePragmas(appDb, isMemory: true);
      _configurePragmas(cacheDb, isMemory: true);
    } else {
      final appFile = File(path);
      resolvedCachePath = cachePath ??
          p.join(
            appFile.parent.path,
            '${p.basenameWithoutExtension(path)}_cache.sqlite',
          );
      appDb = _openAppDatabase(path);
      cacheDb = _openCacheDatabase(resolvedCachePath);
    }

    var instance = MobileDatabase._(appDb, cacheDb);
    instance._initAppSchema();
    try {
      instance._initCacheSchema();
      instance.pruneExpiredCache();
    } catch (_) {
      if (isMemory || resolvedCachePath == null) rethrow;
      try {
        cacheDb.close();
      } catch (_) {}
      _deleteSqliteFiles(resolvedCachePath);
      cacheDb = sqlite3.open(resolvedCachePath);
      _configurePragmas(cacheDb, isMemory: false);
      instance = MobileDatabase._(appDb, cacheDb);
      instance._initCacheSchema();
      instance.pruneExpiredCache();
    }
    return instance;
  }

  static void _configurePragmas(Database db, {required bool isMemory}) {
    if (!isMemory) {
      db.execute('PRAGMA journal_mode = WAL;');
    }
    db.execute('PRAGMA foreign_keys = ON;');
    db.execute('PRAGMA synchronous = NORMAL;');
    db.execute('PRAGMA busy_timeout = 5000;');
  }

  int get appUserVersion =>
      (_appDb.select('PRAGMA user_version;').first.values.first as num).toInt();

  int get cacheUserVersion =>
      (_cacheDb.select('PRAGMA user_version;').first.values.first as num).toInt();

  void _initAppSchema() {
    _appDb.execute('''
      CREATE TABLE IF NOT EXISTS tracks (
        track_key          TEXT PRIMARY KEY,
        platform           TEXT NOT NULL CHECK (platform IN ('wy', 'tx', 'kg', 'kw', 'mg')),
        platform_ref_json  TEXT NOT NULL,
        name               TEXT NOT NULL,
        singer             TEXT NOT NULL,
        album_name         TEXT NOT NULL DEFAULT '',
        duration_ms        INTEGER,
        cover_url          TEXT,
        year               INTEGER,
        track_no           INTEGER,
        disc_no            INTEGER,
        qualities_json     TEXT NOT NULL DEFAULT '{}',
        is_preview         INTEGER NOT NULL DEFAULT 0 CHECK (is_preview IN (0, 1)),
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tracks_platform ON tracks (platform);
      CREATE INDEX IF NOT EXISTS idx_tracks_updated_at ON tracks (updated_at);

      CREATE TABLE IF NOT EXISTS playlists (
        id           TEXT PRIMARY KEY,
        kind         TEXT NOT NULL CHECK (kind IN ('system', 'user', 'online')),
        name         TEXT NOT NULL,
        description  TEXT NOT NULL DEFAULT '',
        cover_url    TEXT,
        sort_order   REAL NOT NULL DEFAULT 0.0,
        play_count   INTEGER NOT NULL DEFAULT 0,
        sync_json    TEXT,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_playlists_order ON playlists (kind, sort_order);

      CREATE TABLE IF NOT EXISTS playlist_tracks (
        playlist_id  TEXT NOT NULL,
        track_key    TEXT NOT NULL REFERENCES tracks(track_key),
        position     REAL NOT NULL,
        added_at     INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_key),
        FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_playlist_tracks_order ON playlist_tracks (playlist_id, position);
      CREATE INDEX IF NOT EXISTS idx_playlist_tracks_track ON playlist_tracks (track_key);

      CREATE TABLE IF NOT EXISTS queue_items (
        item_id      TEXT PRIMARY KEY,
        bucket       TEXT NOT NULL CHECK (bucket IN ('main', 'up_next')),
        position     REAL NOT NULL,
        track_key    TEXT NOT NULL REFERENCES tracks(track_key),
        origin_kind  TEXT CHECK (
          origin_kind IS NULL OR
          origin_kind IN ('library', 'online_playlist', 'chart', 'search', 'roam', 'download', 'manual')
        ),
        origin_id    TEXT,
        added_at     INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_queue_items_bucket_order ON queue_items (bucket, position);
      CREATE INDEX IF NOT EXISTS idx_queue_items_track ON queue_items (track_key);

      CREATE TABLE IF NOT EXISTS player_state (
        id                  INTEGER PRIMARY KEY CHECK (id = 1),
        current_item_id     TEXT,
        current_track_key   TEXT REFERENCES tracks(track_key),
        queue_context_id    TEXT,
        origin_kind         TEXT,
        origin_id           TEXT,
        loop_mode           TEXT NOT NULL DEFAULT 'listLoop',
        shuffle_order_json  TEXT,
        position_ms         INTEGER NOT NULL DEFAULT 0,
        duration_ms         INTEGER NOT NULL DEFAULT 0,
        updated_at          INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS play_history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        track_key   TEXT NOT NULL REFERENCES tracks(track_key),
        played_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_play_history_recent ON play_history (played_at DESC);
      CREATE INDEX IF NOT EXISTS idx_play_history_track ON play_history (track_key);

      CREATE TABLE IF NOT EXISTS user_lyrics (
        track_key   TEXT PRIMARY KEY REFERENCES tracks(track_key),
        lyric       TEXT NOT NULL,
        tlyric      TEXT,
        rlyric      TEXT,
        awlyric     TEXT,
        updated_at  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dislike_rules (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        fingerprint  TEXT NOT NULL UNIQUE,
        track_name   TEXT,
        singer       TEXT,
        raw_rule     TEXT NOT NULL UNIQUE,
        created_at   INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_history (
        keyword      TEXT PRIMARY KEY,
        searched_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_search_history_recent ON search_history (searched_at DESC);

      CREATE TABLE IF NOT EXISTS saved_songlists (
        key         TEXT PRIMARY KEY,
        id          TEXT NOT NULL,
        source      TEXT NOT NULL,
        name        TEXT NOT NULL,
        author      TEXT,
        img         TEXT,
        play_count  TEXT,
        desc        TEXT,
        total       INTEGER,
        saved_at    INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS downloaded_tracks (
        track_key          TEXT PRIMARY KEY REFERENCES tracks(track_key),
        is_single          INTEGER NOT NULL DEFAULT 0 CHECK (is_single IN (0, 1)),
        requested_quality  TEXT NOT NULL,
        actual_quality     TEXT NOT NULL,
        audio_file_key     TEXT NOT NULL,
        audio_ext          TEXT NOT NULL,
        audio_size_bytes   INTEGER NOT NULL DEFAULT 0,
        cover_file_key     TEXT,
        cover_size_bytes   INTEGER NOT NULL DEFAULT 0,
        cover_url          TEXT,
        has_lyric          INTEGER NOT NULL DEFAULT 0 CHECK (has_lyric IN (0, 1)),
        single_added_at    INTEGER,
        downloaded_at      INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_downloaded_tracks_single
        ON downloaded_tracks (is_single, single_added_at DESC);

      CREATE TABLE IF NOT EXISTS download_collections (
        collection_id      TEXT PRIMARY KEY,
        kind               TEXT NOT NULL CHECK (kind IN ('user', 'online', 'chart')),
        source_list_id     TEXT NOT NULL,
        source_platform    TEXT,
        name               TEXT NOT NULL,
        author             TEXT,
        description        TEXT,
        cover_file_key     TEXT,
        cover_size_bytes   INTEGER NOT NULL DEFAULT 0,
        cover_url          TEXT,
        preferred_quality  TEXT NOT NULL,
        auto_sync          INTEGER NOT NULL DEFAULT 0 CHECK (auto_sync IN (0, 1)),
        total_count        INTEGER NOT NULL DEFAULT 0,
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_download_collections_autosync
        ON download_collections (kind, source_list_id, auto_sync);
      CREATE INDEX IF NOT EXISTS idx_download_collections_updated
        ON download_collections (updated_at DESC);

      CREATE TABLE IF NOT EXISTS download_collection_tracks (
        collection_id  TEXT NOT NULL,
        track_key      TEXT NOT NULL REFERENCES tracks(track_key),
        position       REAL NOT NULL,
        status         TEXT NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued', 'resolving', 'downloading', 'paused', 'waiting_wifi', 'completed', 'failed')),
        added_at       INTEGER NOT NULL,
        PRIMARY KEY (collection_id, track_key),
        FOREIGN KEY (collection_id) REFERENCES download_collections(collection_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_download_collection_tracks_order
        ON download_collection_tracks (collection_id, position);
      CREATE INDEX IF NOT EXISTS idx_download_collection_tracks_track
        ON download_collection_tracks (track_key);

      CREATE TABLE IF NOT EXISTS download_tasks (
        task_id            TEXT PRIMARY KEY,
        track_key          TEXT NOT NULL UNIQUE REFERENCES tracks(track_key),
        requested_quality  TEXT NOT NULL,
        target_single      INTEGER NOT NULL DEFAULT 0 CHECK (target_single IN (0, 1)),
        status             TEXT NOT NULL
          CHECK (status IN ('queued', 'resolving', 'downloading', 'paused', 'waiting_wifi', 'failed')),
        progress_bytes     INTEGER NOT NULL DEFAULT 0,
        total_bytes        INTEGER NOT NULL DEFAULT 0,
        error_message      TEXT,
        retry_count        INTEGER NOT NULL DEFAULT 0,
        allow_cellular     INTEGER NOT NULL DEFAULT 0 CHECK (allow_cellular IN (0, 1)),
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_download_tasks_status
        ON download_tasks (status, created_at ASC);

      CREATE TABLE IF NOT EXISTS download_task_targets (
        task_id        TEXT NOT NULL,
        collection_id  TEXT NOT NULL,
        PRIMARY KEY (task_id, collection_id),
        FOREIGN KEY (task_id) REFERENCES download_tasks(task_id) ON DELETE CASCADE,
        FOREIGN KEY (collection_id) REFERENCES download_collections(collection_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_download_task_targets_col
        ON download_task_targets (collection_id);

      CREATE TABLE IF NOT EXISTS asset_pool_refs (
        kind        TEXT NOT NULL CHECK (kind IN ('audio', 'cover')),
        file_key    TEXT NOT NULL,
        track_key   TEXT NOT NULL,
        size_bytes  INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (kind, file_key, track_key)
      );
      CREATE INDEX IF NOT EXISTS idx_asset_pool_refs_file
        ON asset_pool_refs (kind, file_key);

      CREATE TABLE IF NOT EXISTS track_play_stats_monthly (
        month           TEXT NOT NULL,
        track_key       TEXT NOT NULL REFERENCES tracks(track_key),
        play_count      INTEGER NOT NULL DEFAULT 0,
        total_seconds   INTEGER NOT NULL DEFAULT 0,
        last_played_at  INTEGER NOT NULL,
        PRIMARY KEY (month, track_key)
      );
      CREATE INDEX IF NOT EXISTS idx_monthly_stats_rank
        ON track_play_stats_monthly (month, play_count DESC, total_seconds DESC);

      CREATE TABLE IF NOT EXISTS roam_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        fingerprint   TEXT NOT NULL,
        track_key     TEXT NOT NULL,
        artist        TEXT NOT NULL DEFAULT '',
        event_type    TEXT NOT NULL
          CHECK (event_type IN ('complete', 'skip_early', 'skip_mid', 'like', 'dislike', 'play_error')),
        listen_ratio  REAL NOT NULL DEFAULT 0.0,
        tags_json     TEXT,
        created_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_roam_events_recent ON roam_events (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_roam_events_fp ON roam_events (fingerprint);

      CREATE TABLE IF NOT EXISTS roam_weights (
        kind        TEXT NOT NULL CHECK (kind IN ('tag', 'artist', 'cold_tag')),
        item_key    TEXT NOT NULL,
        score       REAL NOT NULL DEFAULT 0.0,
        extra_json  TEXT,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (kind, item_key)
      );
      CREATE INDEX IF NOT EXISTS idx_roam_weights_updated
        ON roam_weights (kind, updated_at DESC);

      CREATE TABLE IF NOT EXISTS roam_recent (
        fingerprint  TEXT PRIMARY KEY,
        played_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_roam_recent_played ON roam_recent (played_at DESC);

      CREATE TABLE IF NOT EXISTS app_kv (
        namespace   TEXT NOT NULL,
        key         TEXT NOT NULL,
        value_json  TEXT NOT NULL,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (namespace, key)
      );
    ''');

    final now = DateTime.now().millisecondsSinceEpoch;
    _appDb.execute(
      '''
      INSERT OR IGNORE INTO playlists (id, kind, name, sort_order, created_at, updated_at) VALUES
        ('default', 'system', '默认试听', 1024.0, ?, ?),
        ('love', 'system', '我的收藏', 2048.0, ?, ?),
        ('last_played', 'system', '最近播放', 3072.0, ?, ?);
      ''',
      [now, now, now, now, now, now],
    );
    _appDb.execute(
      '''
      INSERT OR IGNORE INTO player_state (id, loop_mode, position_ms, duration_ms, updated_at)
      VALUES (1, 'listLoop', 0, 0, ?);
      ''',
      [now],
    );
    _appDb.execute(
      '''
      INSERT OR IGNORE INTO app_kv (namespace, key, value_json, updated_at) VALUES
        ('settings', 'preferred_quality', '"128k"', ?),
        ('settings', 'loop_mode', '"listLoop"', ?),
        ('settings', 'download_wifi_only', '"0"', ?);
      ''',
      [now, now, now],
    );
    _appDb.execute('PRAGMA user_version = $schemaVersion;');
  }

  void _initCacheSchema() {
    _cacheDb.execute('''
      CREATE TABLE IF NOT EXISTS cached_lyrics (
        track_key       TEXT PRIMARY KEY,
        lyric           TEXT NOT NULL,
        tlyric          TEXT,
        rlyric          TEXT,
        awlyric         TEXT,
        updated_at      INTEGER NOT NULL,
        last_access_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cached_lyrics_lru ON cached_lyrics (last_access_at);

      CREATE TABLE IF NOT EXISTS music_url_cache (
        track_key   TEXT NOT NULL,
        quality     TEXT NOT NULL,
        url         TEXT NOT NULL,
        source_id   TEXT NOT NULL DEFAULT 'url-cache',
        expires_at  INTEGER,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (track_key, quality)
      );
      CREATE INDEX IF NOT EXISTS idx_music_url_cache_updated ON music_url_cache (updated_at);

      CREATE TABLE IF NOT EXISTS audio_cache_entries (
        cache_key       TEXT PRIMARY KEY,
        track_key       TEXT,
        platform        TEXT,
        quality         TEXT,
        ext             TEXT NOT NULL,
        content_type    TEXT NOT NULL DEFAULT 'audio/mpeg',
        file_path       TEXT NOT NULL,
        size_bytes      INTEGER NOT NULL DEFAULT 0,
        status          TEXT NOT NULL CHECK (status IN ('partial', 'complete', 'failed')),
        last_access_at  INTEGER NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audio_cache_track ON audio_cache_entries (track_key);
      CREATE INDEX IF NOT EXISTS idx_audio_cache_lru ON audio_cache_entries (status, last_access_at);

      CREATE TABLE IF NOT EXISTS source_scores (
        score_key              TEXT PRIMARY KEY,
        attempts               REAL NOT NULL DEFAULT 0.0,
        successes              REAL NOT NULL DEFAULT 0.0,
        failures               REAL NOT NULL DEFAULT 0.0,
        interruptions          REAL NOT NULL DEFAULT 0.0,
        canceled               INTEGER NOT NULL DEFAULT 0,
        consecutive_failures   INTEGER NOT NULL DEFAULT 0,
        recent_attempts        REAL NOT NULL DEFAULT 0.0,
        recent_successes       REAL NOT NULL DEFAULT 0.0,
        recent_failures        REAL NOT NULL DEFAULT 0.0,
        recent_interruptions   REAL NOT NULL DEFAULT 0.0,
        recent_last_stats_at   INTEGER NOT NULL DEFAULT 0,
        latency_samples        INTEGER NOT NULL DEFAULT 0,
        latency_total_ms       REAL NOT NULL DEFAULT 0.0,
        latency_samples_json   TEXT NOT NULL DEFAULT '[]',
        last_attempt_at        INTEGER NOT NULL DEFAULT 0,
        last_stats_at          INTEGER NOT NULL DEFAULT 0,
        cooldown_until         INTEGER NOT NULL DEFAULT 0,
        updated_at             INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS catalog_snapshots (
        snapshot_key  TEXT PRIMARY KEY,
        payload_json  TEXT NOT NULL,
        expires_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_catalog_snapshots_exp ON catalog_snapshots (expires_at);

      CREATE TABLE IF NOT EXISTS roam_graph_cache (
        bucket        TEXT NOT NULL,
        entry_key     TEXT NOT NULL,
        payload_json  TEXT NOT NULL,
        expires_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        PRIMARY KEY (bucket, entry_key)
      );
      CREATE INDEX IF NOT EXISTS idx_roam_graph_bucket_updated
        ON roam_graph_cache (bucket, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_roam_graph_exp ON roam_graph_cache (expires_at);

      CREATE TABLE IF NOT EXISTS app_logs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        level       TEXT NOT NULL,
        tag         TEXT NOT NULL DEFAULT 'app',
        message     TEXT NOT NULL,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_app_logs_created ON app_logs (created_at DESC);
    ''');
    _cacheDb.execute('PRAGMA user_version = $schemaVersion;');
  }

  T _runAppTx<T>(T Function() action) {
    _appDb.execute('BEGIN TRANSACTION');
    try {
      final res = action();
      _appDb.execute('COMMIT');
      return res;
    } catch (_) {
      _appDb.execute('ROLLBACK');
      rethrow;
    }
  }

  /// Resolves a track identifier to its canonical `TrackId` when possible.
  String resolveCanonicalTrackKey(String rawId, {String? platformHint}) {
    final trimmed = rawId.trim();
    if (trimmed.isEmpty) return trimmed;
    if (isCanonicalTrackId(trimmed)) return trimmed;
    try {
      return canonicalizeTrackId(trimmed, platformHint: platformHint);
    } catch (_) {
      return trimmed;
    }
  }

  /// Computes a sparse `REAL` midpoint position between [prev] and [next], or
  /// returns `null` when precision exhaustion (`< 1e-6` or IEEE-754 collapse)
  /// requires rebalancing the list/bucket.
  static double? computeSparsePosition(double? prev, double? next) {
    if (prev == null && next == null) return sparsePositionStep;
    if (prev == null) return next! - sparsePositionStep;
    if (next == null) return prev + sparsePositionStep;
    if ((next - prev).abs() < sparsePositionRebalanceThreshold) return null;
    final mid = (prev + next) / 2.0;
    if (mid == prev || mid == next) return null;
    return mid;
  }

  // ---- Canonical `tracks` Master Table ----

  String upsertTrack(MusicTrack track, {int? nowMs}) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final trackKey = track.trackKey;
    final platform = isKnownPlatformId(track.source.trim().toLowerCase())
        ? track.source.trim().toLowerCase()
        : 'wy';
    final qualitiesJson = jsonEncode({
      for (final e in track.qualities.entries) e.key.wireValue: e.value.toJson(),
    });
    final platformRefJson = jsonEncode(track.platformExtra.toJson());
    final rawCover = track.picUrl?.trim();
    final cleanCover = (rawCover != null &&
            rawCover.isNotEmpty &&
            !CoverUrlUtils.isKnownInvalidUrl(rawCover))
        ? rawCover
        : null;

    _appDb.execute(
      '''
      INSERT INTO tracks (
        track_key, platform, platform_ref_json, name, singer, album_name,
        duration_ms, cover_url, year, track_no, disc_no, qualities_json,
        is_preview, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(track_key) DO UPDATE SET
        platform = excluded.platform,
        platform_ref_json = excluded.platform_ref_json,
        name = CASE WHEN excluded.name != '' THEN excluded.name ELSE tracks.name END,
        singer = CASE WHEN excluded.singer != '' THEN excluded.singer ELSE tracks.singer END,
        album_name = CASE WHEN excluded.album_name != '' THEN excluded.album_name ELSE tracks.album_name END,
        duration_ms = COALESCE(excluded.duration_ms, tracks.duration_ms),
        cover_url = COALESCE(excluded.cover_url, tracks.cover_url),
        year = COALESCE(excluded.year, tracks.year),
        track_no = COALESCE(excluded.track_no, tracks.track_no),
        disc_no = COALESCE(excluded.disc_no, tracks.disc_no),
        qualities_json = CASE
          WHEN excluded.qualities_json != '{}' THEN excluded.qualities_json
          ELSE tracks.qualities_json
        END,
        is_preview = excluded.is_preview,
        updated_at = excluded.updated_at
      ''',
      [
        trackKey,
        platform,
        platformRefJson,
        track.name,
        track.singer,
        track.albumName,
        track.durationMs,
        cleanCover,
        track.year,
        track.trackNo,
        track.discNo,
        qualitiesJson,
        track.isPreview ? 1 : 0,
        now,
        now,
      ],
    );
    return trackKey;
  }

  /// Ensures a placeholder row exists in `tracks` for FK integrity when storing
  /// lyrics or references by bare `trackKey`.
  String ensureTrackPlaceholder(
    String rawTrackKey, {
    String name = '',
    String singer = '',
    String? interval,
  }) {
    final trackKey = resolveCanonicalTrackKey(rawTrackKey);
    final parsed = parseTrackId(trackKey);
    final platform = (parsed != null && isKnownPlatformId(parsed.platform))
        ? parsed.platform
        : 'wy';
    final nativeId = parsed?.nativeId ?? trackKey;
    final extra = extractPlatformTrackExtra(
      source: platform,
      id: trackKey,
      musicId: nativeId,
    );
    final now = DateTime.now().millisecondsSinceEpoch;
    _appDb.execute(
      '''
      INSERT OR IGNORE INTO tracks (
        track_key, platform, platform_ref_json, name, singer, album_name,
        duration_ms, qualities_json, is_preview, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '', ?, '{}', 0, ?, ?)
      ''',
      [
        trackKey,
        platform,
        jsonEncode(extra.toJson()),
        name,
        singer,
        TrackNormalizer.parseIntervalToMs(interval),
        now,
        now,
      ],
    );
    return trackKey;
  }

  MusicTrack? getTrack(String rawTrackKey) {
    final key = resolveCanonicalTrackKey(rawTrackKey);
    final rows = _appDb.select(
      'SELECT * FROM tracks WHERE track_key = ? LIMIT 1',
      [key],
    );
    if (rows.isEmpty) return null;
    return MusicTrack.fromTrackRow(rows.first);
  }

  void updateTrackCover(String rawTrackKey, String coverUrl) {
    final trimmed = coverUrl.trim();
    if (trimmed.isEmpty || CoverUrlUtils.isKnownInvalidUrl(trimmed)) return;
    final key = resolveCanonicalTrackKey(rawTrackKey);
    _appDb.execute(
      'UPDATE tracks SET cover_url = ?, updated_at = ? WHERE track_key = ?',
      [trimmed, DateTime.now().millisecondsSinceEpoch, key],
    );
  }

  /// Garbage-collects unreferenced rows in `tracks` (no `ON DELETE CASCADE` on
  /// `tracks` per `schema-v1.md` guardrail §1.2.2).
  int gcOrphanTracks() {
    _appDb.execute('''
      DELETE FROM tracks
      WHERE track_key NOT IN (SELECT track_key FROM playlist_tracks)
        AND track_key NOT IN (SELECT track_key FROM queue_items)
        AND track_key NOT IN (
          SELECT current_track_key FROM player_state WHERE current_track_key IS NOT NULL
        )
        AND track_key NOT IN (SELECT track_key FROM play_history)
        AND track_key NOT IN (SELECT track_key FROM user_lyrics)
        AND track_key NOT IN (SELECT track_key FROM downloaded_tracks)
        AND track_key NOT IN (SELECT track_key FROM download_collection_tracks)
        AND track_key NOT IN (SELECT track_key FROM download_tasks)
        AND track_key NOT IN (SELECT track_key FROM track_play_stats_monthly)
    ''');
    return _appDb.updatedRows;
  }

  // ---- Cache Pruning (`cache.sqlite` only; NEVER touches durable `app.sqlite`) ----

  void pruneExpiredCache({int? nowMs}) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final cutoff = now - cacheTtlMs;
    _cacheDb.execute(
      'DELETE FROM music_url_cache WHERE (expires_at IS NOT NULL AND expires_at <= ?) OR updated_at < ?',
      [now, now - 30 * 60 * 1000],
    );
    _cacheDb.execute('DELETE FROM cached_lyrics WHERE updated_at < ?', [cutoff]);
    _cacheDb.execute('DELETE FROM catalog_snapshots WHERE expires_at <= ?', [now]);
    pruneRoamGraphCache(
      nowMs: now,
      mappingTtlMs: 30 * 24 * 60 * 60 * 1000,
      graphTtlMs: 14 * 24 * 60 * 60 * 1000,
    );
  }

  // ---- Short-Lived Resolved Playable URL Cache (`cache.sqlite`) ----

  static (String trackKey, String quality) _splitUrlCacheKey(String rawKey) {
    final idx = rawKey.lastIndexOf('::');
    if (idx > 0 && idx + 2 < rawKey.length) {
      return (rawKey.substring(0, idx), rawKey.substring(idx + 2));
    }
    return (rawKey, '128k');
  }

  ({String url, String sourceId, int expiresAtMs})? getCachedMusicUrl(
    String cacheKey, {
    int maxAgeMs = 10 * 60 * 1000,
    int? nowMs,
  }) {
    final (rawTrackId, quality) = _splitUrlCacheKey(cacheKey);
    final trackKey = resolveCanonicalTrackKey(rawTrackId);
    final rows = _cacheDb.select(
      '''
      SELECT url, source_id, updated_at, expires_at
      FROM music_url_cache
      WHERE track_key = ? AND quality = ?
      LIMIT 1
      ''',
      [trackKey, quality],
    );
    if (rows.isEmpty) return null;
    final row = rows.first;
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final ts = (row['updated_at'] as num?)?.toInt() ?? 0;
    final expiresAt = (row['expires_at'] as num?)?.toInt();
    final maxAgeExpiresAt = ts + maxAgeMs;
    final effectiveExpiresAt =
        expiresAt != null ? math.min(expiresAt, maxAgeExpiresAt) : maxAgeExpiresAt;
    if (now - ts > maxAgeMs || now >= effectiveExpiresAt) {
      deleteCachedMusicUrl(cacheKey);
      return null;
    }
    final url = row['url']?.toString().trim() ?? '';
    if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
    return (
      url: url,
      sourceId: row['source_id']?.toString() ?? 'url-cache',
      expiresAtMs: effectiveExpiresAt,
    );
  }

  void saveCachedMusicUrl(
    String cacheKey,
    String url,
    String sourceId, {
    int ttlMs = 10 * 60 * 1000,
    int? nowMs,
  }) {
    final (rawTrackId, quality) = _splitUrlCacheKey(cacheKey);
    final trackKey = resolveCanonicalTrackKey(rawTrackId);
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    _cacheDb.execute(
      '''
      INSERT INTO music_url_cache (track_key, quality, url, source_id, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(track_key, quality) DO UPDATE SET
        url = excluded.url,
        source_id = excluded.source_id,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
      ''',
      [trackKey, quality, url, sourceId, now + ttlMs, now],
    );
  }

  void deleteCachedMusicUrl(String cacheKey) {
    final (rawTrackId, quality) = _splitUrlCacheKey(cacheKey);
    final trackKey = resolveCanonicalTrackKey(rawTrackId);
    _cacheDb.execute(
      'DELETE FROM music_url_cache WHERE track_key = ? AND quality = ?',
      [trackKey, quality],
    );
  }

  // ---- Persistent Audio Cache Entries (`cache.sqlite`) ----

  List<AudioCacheEntryRow> listAudioCacheEntries({String? status}) {
    final rows = status == null
        ? _cacheDb.select('SELECT * FROM audio_cache_entries')
        : _cacheDb.select(
            'SELECT * FROM audio_cache_entries WHERE status = ?',
            [status],
          );
    return rows.map(_rowToAudioCacheEntry).toList();
  }

  AudioCacheEntryRow? getAudioCacheEntry(String cacheKey) {
    final rows = _cacheDb.select(
      'SELECT * FROM audio_cache_entries WHERE cache_key = ? LIMIT 1',
      [cacheKey],
    );
    if (rows.isEmpty) return null;
    return _rowToAudioCacheEntry(rows.first);
  }

  void upsertAudioCacheEntry(AudioCacheEntryRow entry) {
    _cacheDb.execute(
      '''
      INSERT INTO audio_cache_entries (
        cache_key, track_key, platform, quality, ext, content_type,
        file_path, size_bytes, status, last_access_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        track_key = COALESCE(excluded.track_key, audio_cache_entries.track_key),
        platform = COALESCE(excluded.platform, audio_cache_entries.platform),
        quality = COALESCE(excluded.quality, audio_cache_entries.quality),
        ext = excluded.ext,
        content_type = excluded.content_type,
        file_path = excluded.file_path,
        size_bytes = excluded.size_bytes,
        status = excluded.status,
        last_access_at = excluded.last_access_at
      ''',
      [
        entry.cacheKey,
        entry.trackKey,
        entry.platform,
        entry.quality,
        entry.ext,
        entry.contentType,
        entry.filePath,
        entry.sizeBytes,
        entry.status,
        entry.lastAccessAt,
        entry.createdAt,
      ],
    );
  }

  void touchAudioCacheAccess(String cacheKey, int lastAccessAt) {
    _cacheDb.execute(
      'UPDATE audio_cache_entries SET last_access_at = ? WHERE cache_key = ?',
      [lastAccessAt, cacheKey],
    );
  }

  void deleteAudioCacheEntry(String cacheKey) {
    _cacheDb.execute(
      'DELETE FROM audio_cache_entries WHERE cache_key = ?',
      [cacheKey],
    );
  }

  void clearAudioCacheEntries({String? exceptKey}) {
    if (exceptKey != null && exceptKey.isNotEmpty) {
      _cacheDb.execute(
        'DELETE FROM audio_cache_entries WHERE cache_key != ?',
        [exceptKey],
      );
    } else {
      _cacheDb.execute('DELETE FROM audio_cache_entries');
    }
  }

  static AudioCacheEntryRow _rowToAudioCacheEntry(Row r) {
    return AudioCacheEntryRow(
      cacheKey: r['cache_key'].toString(),
      trackKey: r['track_key']?.toString(),
      platform: r['platform']?.toString(),
      quality: r['quality']?.toString(),
      ext: r['ext'].toString(),
      contentType: r['content_type']?.toString() ?? 'audio/mpeg',
      filePath: r['file_path'].toString(),
      sizeBytes: (r['size_bytes'] as num?)?.toInt() ?? 0,
      status: r['status']?.toString() ?? 'complete',
      lastAccessAt: (r['last_access_at'] as num?)?.toInt() ?? 0,
      createdAt: (r['created_at'] as num?)?.toInt() ?? 0,
    );
  }

  // ---- Persistent Catalog Snapshots (`cache.sqlite`) ----

  String? getCatalogSnapshot(
    String key, {
    int maxAgeMs = 24 * 60 * 60 * 1000,
  }) {
    final rows = _cacheDb.select(
      'SELECT payload_json, updated_at, expires_at FROM catalog_snapshots WHERE snapshot_key = ? LIMIT 1',
      [key],
    );
    if (rows.isEmpty) return null;
    final now = DateTime.now().millisecondsSinceEpoch;
    final ts = (rows.first['updated_at'] as num?)?.toInt() ?? 0;
    final expiresAt = (rows.first['expires_at'] as num?)?.toInt() ?? 0;
    if (now - ts > maxAgeMs || (expiresAt > 0 && now >= expiresAt)) {
      return null;
    }
    return rows.first['payload_json']?.toString();
  }

  void saveCatalogSnapshot(
    String key,
    String payloadJson, {
    int ttlMs = 24 * 60 * 60 * 1000,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _cacheDb.execute(
      '''
      INSERT INTO catalog_snapshots (snapshot_key, payload_json, expires_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(snapshot_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
      ''',
      [key, payloadJson, now + ttlMs, now],
    );
  }

  // ---- Typed App KV Settings (`app_kv`) ----

  String? getSetting(String key, {String namespace = 'settings'}) {
    final rows = _appDb.select(
      'SELECT value_json FROM app_kv WHERE namespace = ? AND key = ? LIMIT 1',
      [namespace, key],
    );
    if (rows.isEmpty) return null;
    final raw = rows.first['value_json']?.toString();
    if (raw == null) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is String) return decoded;
      if (decoded is bool) return decoded ? '1' : '0';
      if (decoded is num) return decoded.toString();
      return raw;
    } catch (_) {
      return raw;
    }
  }

  void setSetting(String key, String value, {String namespace = 'settings'}) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _appDb.execute(
      '''
      INSERT INTO app_kv (namespace, key, value_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(namespace, key) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
      ''',
      [namespace, key, jsonEncode(value), now],
    );
  }

  bool getBoolSetting(
    String key, {
    bool defaultValue = false,
    String namespace = 'settings',
  }) {
    final raw = getSetting(key, namespace: namespace)?.trim().toLowerCase();
    if (raw == null || raw.isEmpty) return defaultValue;
    if (raw == '1' || raw == 'true') return true;
    if (raw == '0' || raw == 'false') return false;
    return defaultValue;
  }

  void setBoolSetting(
    String key,
    bool value, {
    String namespace = 'settings',
  }) {
    setSetting(key, value ? '1' : '0', namespace: namespace);
  }

  int? getIntSetting(String key, {String namespace = 'settings'}) {
    final raw = getSetting(key, namespace: namespace);
    return raw == null ? null : int.tryParse(raw);
  }

  void setIntSetting(
    String key,
    int value, {
    String namespace = 'settings',
  }) {
    setSetting(key, value.toString(), namespace: namespace);
  }

  // ---- Playlists (`playlists` + `playlist_tracks` with sparse REAL ordering) ----

  List<UserPlaylist> getPlaylists() {
    final rows = _appDb.select('''
      SELECT l.id, l.name, l.kind, l.sort_order, l.description,
             COALESCE(
               NULLIF(l.cover_url, ''),
               (SELECT t.cover_url
                FROM playlist_tracks pt
                JOIN tracks t ON t.track_key = pt.track_key
                WHERE pt.playlist_id = l.id
                ORDER BY pt.position ASC, pt.rowid ASC
                LIMIT 1)
             ) AS cover_url,
             (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = l.id) AS track_count
      FROM playlists l
      ORDER BY l.sort_order ASC, l.rowid ASC
    ''');
    return rows
        .map(
          (r) => UserPlaylist(
            id: r['id'].toString(),
            name: r['name'].toString(),
            kind: PlaylistKind.fromWire(r['kind']?.toString()),
            sortOrder: (r['sort_order'] as num?)?.toDouble() ?? 0.0,
            trackCount: (r['track_count'] as num?)?.toInt() ?? 0,
            description: r['description']?.toString() ?? '',
            coverUrl: r['cover_url']?.toString(),
          ),
        )
        .toList();
  }

  UserPlaylist createPlaylist(String name) {
    final id = 'user_${DateTime.now().millisecondsSinceEpoch}_${_playlistIdSeq++}';
    final maxPosRows =
        _appDb.select('SELECT COALESCE(MAX(sort_order), 3072.0) AS p FROM playlists');
    final nextPos = (maxPosRows.first['p'] as num).toDouble() + sparsePositionStep;
    final now = DateTime.now().millisecondsSinceEpoch;
    final trimmed = name.trim();
    _appDb.execute(
      '''
      INSERT INTO playlists (id, kind, name, sort_order, created_at, updated_at)
      VALUES (?, 'user', ?, ?, ?, ?)
      ''',
      [id, trimmed, nextPos, now, now],
    );
    return UserPlaylist(
      id: id,
      name: trimmed,
      kind: PlaylistKind.user,
      sortOrder: nextPos,
    );
  }

  void renamePlaylist(String playlistId, String newName) {
    if (playlistId == 'default' || playlistId == 'love' || playlistId == 'last_played') {
      return;
    }
    _appDb.execute(
      'UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?',
      [newName.trim(), DateTime.now().millisecondsSinceEpoch, playlistId],
    );
  }

  void deletePlaylist(String playlistId) {
    if (playlistId == 'default' || playlistId == 'love' || playlistId == 'last_played') {
      return;
    }
    _runAppTx(() {
      // `playlist_tracks` cascades via FK ON DELETE CASCADE; `tracks` is NOT cascaded.
      _appDb.execute('DELETE FROM playlists WHERE id = ?', [playlistId]);
    });
  }

  List<MusicTrack> getPlaylistTracks(String listId) {
    final rows = _appDb.select(
      '''
      SELECT t.*
      FROM playlist_tracks pt
      JOIN tracks t ON t.track_key = pt.track_key
      WHERE pt.playlist_id = ?
      ORDER BY pt.position ASC, pt.rowid ASC
      ''',
      [listId],
    );
    return rows.map((r) => MusicTrack.fromTrackRow(r)).toList();
  }

  Set<String> getPlaylistTrackKeys(String listId) {
    final rows = _appDb.select(
      'SELECT track_key FROM playlist_tracks WHERE playlist_id = ?',
      [listId],
    );
    return rows.map((r) => r['track_key'].toString()).toSet();
  }

  bool isTrackInPlaylist(String listId, String trackId) {
    final key = resolveCanonicalTrackKey(trackId);
    final rows = _appDb.select(
      'SELECT 1 FROM playlist_tracks WHERE playlist_id = ? AND track_key = ? LIMIT 1',
      [listId, key],
    );
    return rows.isNotEmpty;
  }

  void addTrackToPlaylist(
    String listId,
    MusicTrack track, {
    bool prepend = false,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _runAppTx(() {
      final trackKey = upsertTrack(track, nowMs: now);
      final posRows = _appDb.select(
        prepend
            ? 'SELECT MIN(position) AS p FROM playlist_tracks WHERE playlist_id = ?'
            : 'SELECT MAX(position) AS p FROM playlist_tracks WHERE playlist_id = ?',
        [listId],
      );
      final existingBoundary = (posRows.first['p'] as num?)?.toDouble();
      final pos = prepend
          ? (existingBoundary == null
              ? sparsePositionStep
              : existingBoundary - sparsePositionStep)
          : (existingBoundary == null
              ? sparsePositionStep
              : existingBoundary + sparsePositionStep);

      _appDb.execute(
        '''
        INSERT INTO playlist_tracks (playlist_id, track_key, position, added_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(playlist_id, track_key) DO UPDATE SET
          position = excluded.position,
          added_at = excluded.added_at
        ''',
        [listId, trackKey, pos, now],
      );

      if (listId == 'last_played') {
        _appDb.execute('''
          DELETE FROM playlist_tracks
          WHERE playlist_id = 'last_played'
            AND track_key NOT IN (
              SELECT track_key FROM playlist_tracks
              WHERE playlist_id = 'last_played'
              ORDER BY position ASC LIMIT 200
            )
        ''');
      }
    });
  }

  /// Resolves the target 0-based insertion index from pre-rebalance sorted
  /// positions so sparse-order rebalancing preserves the caller's exact slot.
  static int _resolveSlotIndexBeforeRebalance(
    List<double> sortedPositions, {
    double? prevPosition,
    double? nextPosition,
  }) {
    if (prevPosition == null && nextPosition == null) {
      return sortedPositions.length;
    }
    if (prevPosition == null) {
      final idx = sortedPositions.indexWhere((p) => p >= nextPosition!);
      return idx == -1 ? sortedPositions.length : idx;
    }
    if (nextPosition == null || prevPosition < nextPosition) {
      var count = 0;
      for (final p in sortedPositions) {
        if (p <= prevPosition) {
          count++;
        } else {
          break;
        }
      }
      return count;
    }
    final firstAtOrAfter = sortedPositions.indexWhere((p) => p >= nextPosition);
    if (firstAtOrAfter == -1) return sortedPositions.length;
    return (firstAtOrAfter + 1).clamp(0, sortedPositions.length);
  }

  /// Inserts or moves [track] in [listId] between optional neighbor positions
  /// using sparse `REAL` midpoint ordering, triggering an atomic rebalance if
  /// precision drops below [sparsePositionRebalanceThreshold] while preserving
  /// the exact target slot.
  double insertOrMovePlaylistTrackBetween(
    String listId,
    MusicTrack track, {
    int? targetIndex,
    double? prevPosition,
    double? nextPosition,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    return _runAppTx(() {
      final trackKey = upsertTrack(track, nowMs: now);
      var pos = computeSparsePosition(prevPosition, nextPosition);
      if (pos == null) {
        final int slotIdx;
        if (targetIndex != null) {
          slotIdx = targetIndex;
        } else {
          final oldRows = _appDb.select(
            '''
            SELECT position
            FROM playlist_tracks
            WHERE playlist_id = ? AND track_key != ?
            ORDER BY position ASC, rowid ASC
            ''',
            [listId, trackKey],
          );
          slotIdx = _resolveSlotIndexBeforeRebalance(
            oldRows.map((r) => (r['position'] as num).toDouble()).toList(),
            prevPosition: prevPosition,
            nextPosition: nextPosition,
          );
        }
        _rebalancePlaylistPositionsInTx(listId);
        final rows = _appDb.select(
          '''
          SELECT track_key, position
          FROM playlist_tracks
          WHERE playlist_id = ? AND track_key != ?
          ORDER BY position ASC, rowid ASC
          ''',
          [listId, trackKey],
        );
        final idx = slotIdx.clamp(0, rows.length);
        final newPrev =
            idx > 0 ? (rows[idx - 1]['position'] as num).toDouble() : null;
        final newNext =
            idx < rows.length ? (rows[idx]['position'] as num).toDouble() : null;
        pos = computeSparsePosition(newPrev, newNext) ?? sparsePositionStep;
      }
      _appDb.execute(
        '''
        INSERT INTO playlist_tracks (playlist_id, track_key, position, added_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(playlist_id, track_key) DO UPDATE SET
          position = excluded.position,
          added_at = excluded.added_at
        ''',
        [listId, trackKey, pos, now],
      );
      return pos;
    });
  }

  void rebalancePlaylistPositions(String listId) {
    _runAppTx(() => _rebalancePlaylistPositionsInTx(listId));
  }

  void _rebalancePlaylistPositionsInTx(String listId) {
    final rows = _appDb.select(
      'SELECT track_key FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC, rowid ASC',
      [listId],
    );
    for (var i = 0; i < rows.length; i++) {
      _appDb.execute(
        'UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_key = ?',
        [(i + 1) * sparsePositionStep, listId, rows[i]['track_key']],
      );
    }
  }

  void removeTrackFromPlaylist(String listId, String trackId) {
    final key = resolveCanonicalTrackKey(trackId);
    _appDb.execute(
      'DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_key = ?',
      [listId, key],
    );
  }

  /// Moves a single playlist track from [oldIndex] to [newIndex] (Flutter
  /// `ReorderableListView` index semantics) using O(1) sparse `REAL` midpoint
  /// positioning, rebalancing only on float precision exhaustion.
  double? movePlaylistTrack(String listId, int oldIndex, int newIndex) {
    return _runAppTx(() {
      final rows = _appDb.select(
        '''
        SELECT track_key, position
        FROM playlist_tracks
        WHERE playlist_id = ?
        ORDER BY position ASC, rowid ASC
        ''',
        [listId],
      );
      if (oldIndex < 0 || oldIndex >= rows.length) return null;
      if (newIndex < 0 || newIndex > rows.length) return null;
      var targetIndex = newIndex;
      if (oldIndex < targetIndex) {
        targetIndex -= 1;
      }
      if (oldIndex == targetIndex) {
        return (rows[oldIndex]['position'] as num).toDouble();
      }

      final entries = rows
          .map((r) => (
                trackKey: r['track_key'].toString(),
                position: (r['position'] as num).toDouble(),
              ))
          .toList();
      final moved = entries.removeAt(oldIndex);
      final clampedTarget = targetIndex.clamp(0, entries.length);
      final prevPos = clampedTarget > 0 ? entries[clampedTarget - 1].position : null;
      final nextPos =
          clampedTarget < entries.length ? entries[clampedTarget].position : null;

      var pos = computeSparsePosition(prevPos, nextPos);
      if (pos == null) {
        _rebalancePlaylistPositionsInTx(listId);
        final refreshed = _appDb.select(
          '''
          SELECT track_key, position
          FROM playlist_tracks
          WHERE playlist_id = ? AND track_key != ?
          ORDER BY position ASC, rowid ASC
          ''',
          [listId, moved.trackKey],
        );
        final idx = clampedTarget.clamp(0, refreshed.length);
        final newPrev =
            idx > 0 ? (refreshed[idx - 1]['position'] as num).toDouble() : null;
        final newNext = idx < refreshed.length
            ? (refreshed[idx]['position'] as num).toDouble()
            : null;
        pos = computeSparsePosition(newPrev, newNext) ?? sparsePositionStep;
      }

      _appDb.execute(
        'UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_key = ?',
        [pos, listId, moved.trackKey],
      );
      return pos;
    });
  }

  void reorderPlaylistTracks(String listId, List<MusicTrack> orderedTracks) {
    _runAppTx(() {
      for (var i = 0; i < orderedTracks.length; i++) {
        _appDb.execute(
          'UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_key = ?',
          [(i + 1) * sparsePositionStep, listId, orderedTracks[i].trackKey],
        );
      }
    });
  }

  List<MusicTrack> getAllCustomPlaylistTracks({int limit = 300}) {
    final rows = _appDb.select(
      '''
      SELECT DISTINCT t.*
      FROM playlist_tracks pt
      JOIN tracks t ON t.track_key = pt.track_key
      WHERE pt.playlist_id NOT IN ('love', 'last_played')
      LIMIT ?
      ''',
      [limit],
    );
    return rows.map((r) => MusicTrack.fromTrackRow(r)).toList();
  }

  // ---- Queue (`queue_items`) & Singleton `player_state` ----

  List<PersistedQueueItem> getQueueItems({QueueBucket? bucket}) {
    final rows = bucket == null
        ? _appDb.select('''
            SELECT q.item_id, q.bucket, q.position, q.origin_kind, q.origin_id, q.added_at, t.*
            FROM queue_items q
            JOIN tracks t ON t.track_key = q.track_key
            ORDER BY CASE q.bucket WHEN 'up_next' THEN 0 ELSE 1 END, q.position ASC, q.rowid ASC
          ''')
        : _appDb.select(
            '''
            SELECT q.item_id, q.bucket, q.position, q.origin_kind, q.origin_id, q.added_at, t.*
            FROM queue_items q
            JOIN tracks t ON t.track_key = q.track_key
            WHERE q.bucket = ?
            ORDER BY q.position ASC, q.rowid ASC
            ''',
            [bucket.wireValue],
          );
    return rows
        .map(
          (r) => PersistedQueueItem(
            itemId: r['item_id'].toString(),
            bucket: QueueBucket.fromWire(r['bucket']?.toString()),
            position: (r['position'] as num).toDouble(),
            track: MusicTrack.fromTrackRow(r),
            originKind: QueueOriginKind.tryFromWire(r['origin_kind']?.toString()),
            originId: r['origin_id']?.toString(),
            addedAt: (r['added_at'] as num?)?.toInt() ?? 0,
          ),
        )
        .toList();
  }

  List<MusicTrack> getPlayQueue() {
    return getQueueItems(bucket: QueueBucket.main)
        .map((e) => e.track)
        .toList();
  }

  void replaceQueueItems(
    List<PersistedQueueItem> items, {
    QueueBucket? onlyBucket,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _runAppTx(() {
      if (onlyBucket != null) {
        _appDb.execute(
          'DELETE FROM queue_items WHERE bucket = ?',
          [onlyBucket.wireValue],
        );
      } else {
        _appDb.execute('DELETE FROM queue_items');
      }
      for (final item in items) {
        final trackKey = upsertTrack(item.track, nowMs: now);
        _appDb.execute(
          '''
          INSERT INTO queue_items (item_id, bucket, position, track_key, origin_kind, origin_id, added_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ''',
          [
            item.itemId,
            item.bucket.wireValue,
            item.position,
            trackKey,
            item.originKind?.wireValue,
            item.originId,
            item.addedAt,
          ],
        );
      }
    });
  }

  /// Incrementally inserts a single queue item using sparse `REAL` positioning
  /// without wiping the `queue_items` table, preserving the exact target slot
  /// if midpoint precision triggers a bucket rebalance.
  double insertQueueItemIncremental({
    required String itemId,
    required MusicTrack track,
    QueueBucket bucket = QueueBucket.main,
    int? targetIndex,
    double? prevPosition,
    double? nextPosition,
    QueueOriginKind? originKind,
    String? originId,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    return _runAppTx(() {
      final trackKey = upsertTrack(track, nowMs: now);
      var pos = computeSparsePosition(prevPosition, nextPosition);
      if (pos == null) {
        final int slotIdx;
        if (targetIndex != null) {
          slotIdx = targetIndex;
        } else {
          final oldRows = _appDb.select(
            'SELECT position FROM queue_items WHERE bucket = ? AND item_id != ? ORDER BY position ASC, rowid ASC',
            [bucket.wireValue, itemId],
          );
          slotIdx = _resolveSlotIndexBeforeRebalance(
            oldRows.map((r) => (r['position'] as num).toDouble()).toList(),
            prevPosition: prevPosition,
            nextPosition: nextPosition,
          );
        }
        _rebalanceQueueBucketInTx(bucket);
        final rows = _appDb.select(
          'SELECT position FROM queue_items WHERE bucket = ? AND item_id != ? ORDER BY position ASC, rowid ASC',
          [bucket.wireValue, itemId],
        );
        final idx = slotIdx.clamp(0, rows.length);
        final newPrev =
            idx > 0 ? (rows[idx - 1]['position'] as num).toDouble() : null;
        final newNext =
            idx < rows.length ? (rows[idx]['position'] as num).toDouble() : null;
        pos = computeSparsePosition(newPrev, newNext) ?? sparsePositionStep;
      }
      _appDb.execute(
        '''
        INSERT INTO queue_items (item_id, bucket, position, track_key, origin_kind, origin_id, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          bucket = excluded.bucket,
          position = excluded.position,
          track_key = excluded.track_key,
          origin_kind = excluded.origin_kind,
          origin_id = excluded.origin_id
        ''',
        [
          itemId,
          bucket.wireValue,
          pos,
          trackKey,
          originKind?.wireValue,
          originId,
          now,
        ],
      );
      return pos;
    });
  }

  /// Incrementally moves a single queue item by sparse `REAL` position.
  /// Rebalances the bucket atomically if midpoint precision drops below `1e-6`,
  /// preserving the exact target slot.
  double moveQueueItemIncremental({
    required String itemId,
    QueueBucket bucket = QueueBucket.main,
    int? targetIndex,
    double? prevPosition,
    double? nextPosition,
  }) {
    return _runAppTx(() {
      var pos = computeSparsePosition(prevPosition, nextPosition);
      if (pos == null) {
        final int slotIdx;
        if (targetIndex != null) {
          slotIdx = targetIndex;
        } else {
          final oldRows = _appDb.select(
            'SELECT position FROM queue_items WHERE bucket = ? AND item_id != ? ORDER BY position ASC, rowid ASC',
            [bucket.wireValue, itemId],
          );
          slotIdx = _resolveSlotIndexBeforeRebalance(
            oldRows.map((r) => (r['position'] as num).toDouble()).toList(),
            prevPosition: prevPosition,
            nextPosition: nextPosition,
          );
        }
        _rebalanceQueueBucketInTx(bucket);
        final rows = _appDb.select(
          'SELECT item_id, position FROM queue_items WHERE bucket = ? AND item_id != ? ORDER BY position ASC, rowid ASC',
          [bucket.wireValue, itemId],
        );
        final idx = slotIdx.clamp(0, rows.length);
        final newPrev = idx > 0 ? (rows[idx - 1]['position'] as num).toDouble() : null;
        final newNext = idx < rows.length ? (rows[idx]['position'] as num).toDouble() : null;
        pos = computeSparsePosition(newPrev, newNext) ?? sparsePositionStep;
      }
      _appDb.execute(
        'UPDATE queue_items SET bucket = ?, position = ? WHERE item_id = ?',
        [bucket.wireValue, pos, itemId],
      );
      return pos;
    });
  }

  void removeQueueItemIncremental(String itemId) {
    _appDb.execute('DELETE FROM queue_items WHERE item_id = ?', [itemId]);
  }

  void removeQueueItemsByTrackKey(String rawTrackKey, {QueueBucket? bucket}) {
    final key = resolveCanonicalTrackKey(rawTrackKey);
    if (bucket != null) {
      _appDb.execute(
        'DELETE FROM queue_items WHERE track_key = ? AND bucket = ?',
        [key, bucket.wireValue],
      );
    } else {
      _appDb.execute('DELETE FROM queue_items WHERE track_key = ?', [key]);
    }
  }

  void rebalanceQueueBucket(QueueBucket bucket) {
    _runAppTx(() => _rebalanceQueueBucketInTx(bucket));
  }

  void _rebalanceQueueBucketInTx(QueueBucket bucket) {
    final rows = _appDb.select(
      'SELECT item_id FROM queue_items WHERE bucket = ? ORDER BY position ASC, rowid ASC',
      [bucket.wireValue],
    );
    for (var i = 0; i < rows.length; i++) {
      _appDb.execute(
        'UPDATE queue_items SET position = ? WHERE item_id = ?',
        [(i + 1) * sparsePositionStep, rows[i]['item_id']],
      );
    }
  }

  void savePlayQueue(
    List<MusicTrack> queue, {
    int currentIndex = 0,
    int positionMs = 0,
    String? queueContextId,
    QueueOriginKind? originKind,
    String? originId,
    PlaybackLoopMode? loopMode,
    List<String>? shuffleOrder,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final items = <PersistedQueueItem>[];
    for (var i = 0; i < queue.length; i++) {
      final track = queue[i];
      items.add(
        PersistedQueueItem(
          itemId: 'q_${i}_${track.trackKey}',
          bucket: QueueBucket.main,
          position: (i + 1) * sparsePositionStep,
          track: track,
          originKind: originKind,
          originId: originId,
          addedAt: now,
        ),
      );
    }
    replaceQueueItems(items, onlyBucket: QueueBucket.main);
    final safeIdx =
        queue.isEmpty ? -1 : currentIndex.clamp(0, queue.length - 1);
    savePlayerState(
      currentItemId: safeIdx >= 0 ? items[safeIdx].itemId : null,
      currentTrackKey: safeIdx >= 0 ? queue[safeIdx].trackKey : null,
      queueContextId: queueContextId,
      clearQueueContext: queueContextId == null,
      originKind: originKind,
      originId: originId,
      loopMode: loopMode,
      shuffleOrder: shuffleOrder,
      positionMs: positionMs,
    );
    setSetting('queue_current_index', (safeIdx < 0 ? 0 : safeIdx).toString());
    setSetting('queue_position_ms', positionMs.toString());
  }

  PersistedPlayerState getPlayerState() {
    final rows = _appDb.select('SELECT * FROM player_state WHERE id = 1 LIMIT 1');
    if (rows.isEmpty) return const PersistedPlayerState();
    final r = rows.first;
    final loopRaw = r['loop_mode']?.toString() ?? 'listLoop';
    final loopMode = PlaybackLoopMode.values.firstWhere(
      (m) => m.name == loopRaw,
      orElse: () => PlaybackLoopMode.listLoop,
    );
    var shuffleOrder = const <String>[];
    final shuffleRaw = r['shuffle_order_json']?.toString();
    if (shuffleRaw != null && shuffleRaw.isNotEmpty) {
      try {
        final decoded = jsonDecode(shuffleRaw);
        if (decoded is List) {
          shuffleOrder = List<String>.unmodifiable(
            decoded.map((e) => e.toString()).where((s) => s.isNotEmpty),
          );
        }
      } catch (_) {}
    }
    return PersistedPlayerState(
      currentItemId: r['current_item_id']?.toString(),
      currentTrackKey: r['current_track_key']?.toString(),
      queueContextId: r['queue_context_id']?.toString(),
      originKind: QueueOriginKind.tryFromWire(r['origin_kind']?.toString()),
      originId: r['origin_id']?.toString(),
      loopMode: loopMode,
      shuffleOrder: shuffleOrder,
      positionMs: (r['position_ms'] as num?)?.toInt() ?? 0,
      durationMs: (r['duration_ms'] as num?)?.toInt() ?? 0,
      updatedAt: (r['updated_at'] as num?)?.toInt() ?? 0,
    );
  }

  void savePlayerState({
    String? currentItemId,
    bool clearCurrentItem = false,
    String? currentTrackKey,
    bool clearCurrentTrack = false,
    String? queueContextId,
    bool clearQueueContext = false,
    QueueOriginKind? originKind,
    bool clearOrigin = false,
    String? originId,
    PlaybackLoopMode? loopMode,
    List<String>? shuffleOrder,
    int? positionMs,
    int? durationMs,
  }) {
    final prev = getPlayerState();
    final nextItemId =
        clearCurrentItem ? null : (currentItemId ?? prev.currentItemId);
    final rawTrackKey =
        clearCurrentTrack ? null : (currentTrackKey ?? prev.currentTrackKey);
    final nextTrackKey = rawTrackKey != null && rawTrackKey.isNotEmpty
        ? ensureTrackPlaceholder(rawTrackKey)
        : null;
    final nextContext =
        clearQueueContext ? null : (queueContextId ?? prev.queueContextId);
    final nextOriginKind =
        clearOrigin ? null : (originKind ?? prev.originKind);
    final nextOriginId = clearOrigin ? null : (originId ?? prev.originId);
    final nextLoop = loopMode ?? prev.loopMode;
    final nextShuffle = shuffleOrder ?? prev.shuffleOrder;
    final nextPos = positionMs ?? prev.positionMs;
    final nextDur = durationMs ?? prev.durationMs;
    final now = DateTime.now().millisecondsSinceEpoch;

    _appDb.execute(
      '''
      INSERT INTO player_state (
        id, current_item_id, current_track_key, queue_context_id,
        origin_kind, origin_id, loop_mode, shuffle_order_json,
        position_ms, duration_ms, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        current_item_id = excluded.current_item_id,
        current_track_key = excluded.current_track_key,
        queue_context_id = excluded.queue_context_id,
        origin_kind = excluded.origin_kind,
        origin_id = excluded.origin_id,
        loop_mode = excluded.loop_mode,
        shuffle_order_json = excluded.shuffle_order_json,
        position_ms = excluded.position_ms,
        duration_ms = excluded.duration_ms,
        updated_at = excluded.updated_at
      ''',
      [
        nextItemId,
        nextTrackKey,
        nextContext,
        nextOriginKind?.wireValue,
        nextOriginId,
        nextLoop.name,
        jsonEncode(nextShuffle),
        nextPos,
        nextDur,
        now,
      ],
    );
  }

  // ---- Lyrics: Durable `user_lyrics` (`app.sqlite`) + Ephemeral `cached_lyrics` (`cache.sqlite`) ----

  LyricData? getCachedLyric(String trackId) {
    final key = resolveCanonicalTrackKey(trackId);
    final durable = getDownloadedLyric(key);
    if (durable != null) return durable;

    final rows = _cacheDb.select(
      'SELECT lyric, tlyric, rlyric, awlyric FROM cached_lyrics WHERE track_key = ? LIMIT 1',
      [key],
    );
    if (rows.isEmpty) return null;
    final lrc = rows.first['lyric']?.toString() ?? '';
    if (lrc.isEmpty) return null;
    final tlrc = rows.first['tlyric']?.toString();
    final rlrc = rows.first['rlyric']?.toString();
    final awlrc = rows.first['awlyric']?.toString();
    _cacheDb.execute(
      'UPDATE cached_lyrics SET last_access_at = ? WHERE track_key = ?',
      [DateTime.now().millisecondsSinceEpoch, key],
    );
    return LyricData(
      lyric: lrc,
      tlyric: tlrc,
      rlyric: rlrc,
      awlyric: awlrc,
      lines: LyricData.parseLrc(lrc, tlrc, rlrc, awlrc),
    );
  }

  void saveCachedLyric(MusicTrack track, LyricData data, {String type = 'raw'}) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final key = track.trackKey;
    if (type == 'edit' || type == 'downloaded') {
      upsertTrack(track, nowMs: now);
      _appDb.execute(
        '''
        INSERT INTO user_lyrics (track_key, lyric, tlyric, rlyric, awlyric, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_key) DO UPDATE SET
          lyric = excluded.lyric,
          tlyric = excluded.tlyric,
          rlyric = excluded.rlyric,
          awlyric = excluded.awlyric,
          updated_at = excluded.updated_at
        ''',
        [key, data.lyric, data.tlyric, data.rlyric, data.awlyric, now],
      );
      return;
    }

    _cacheDb.execute(
      '''
      INSERT INTO cached_lyrics (track_key, lyric, tlyric, rlyric, awlyric, updated_at, last_access_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(track_key) DO UPDATE SET
        lyric = excluded.lyric,
        tlyric = excluded.tlyric,
        rlyric = excluded.rlyric,
        awlyric = excluded.awlyric,
        updated_at = excluded.updated_at,
        last_access_at = excluded.last_access_at
      ''',
      [key, data.lyric, data.tlyric, data.rlyric, data.awlyric, now, now],
    );
  }

  /// Stores an offline/user lyric in durable `app.sqlite` `user_lyrics`
  /// (completely isolated from `cache.sqlite` pruning).
  void saveDownloadedLyric(
    String trackId, {
    required String name,
    String? singer,
    String? interval,
    required String lyric,
    String? tlyric,
    String? rlyric,
    String? awlyric,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final key = ensureTrackPlaceholder(
      trackId,
      name: name,
      singer: singer ?? '',
      interval: interval,
    );
    _appDb.execute(
      '''
      INSERT INTO user_lyrics (track_key, lyric, tlyric, rlyric, awlyric, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(track_key) DO UPDATE SET
        lyric = excluded.lyric,
        tlyric = excluded.tlyric,
        rlyric = excluded.rlyric,
        awlyric = excluded.awlyric,
        updated_at = excluded.updated_at
      ''',
      [key, lyric, tlyric, rlyric, awlyric, now],
    );
  }

  LyricData? getDownloadedLyric(String trackId) {
    final key = resolveCanonicalTrackKey(trackId);
    final rows = _appDb.select(
      'SELECT lyric, tlyric, rlyric, awlyric FROM user_lyrics WHERE track_key = ? LIMIT 1',
      [key],
    );
    if (rows.isEmpty) return null;
    final lrc = rows.first['lyric']?.toString() ?? '';
    if (lrc.isEmpty) return null;
    final tlrc = rows.first['tlyric']?.toString();
    final rlrc = rows.first['rlyric']?.toString();
    final awlrc = rows.first['awlyric']?.toString();
    return LyricData(
      lyric: lrc,
      tlyric: tlrc,
      rlyric: rlrc,
      awlyric: awlrc,
      lines: LyricData.parseLrc(lrc, tlrc, rlrc, awlrc),
    );
  }

  void deleteDownloadedLyric(String trackId) {
    final key = resolveCanonicalTrackKey(trackId);
    _appDb.execute('DELETE FROM user_lyrics WHERE track_key = ?', [key]);
  }

  // ---- Source Scores (`cache.sqlite` structured columns) ----

  Map<String, Map<String, dynamic>> loadAllSourceScores() {
    final rows = _cacheDb.select('SELECT * FROM source_scores');
    final out = <String, Map<String, dynamic>>{};
    for (final r in rows) {
      List<dynamic> samples = const [];
      try {
        final decoded = jsonDecode(r['latency_samples_json']?.toString() ?? '[]');
        if (decoded is List) samples = decoded;
      } catch (_) {}
      out[r['score_key'].toString()] = <String, dynamic>{
        'attempts': (r['attempts'] as num?)?.toDouble() ?? 0.0,
        'successes': (r['successes'] as num?)?.toDouble() ?? 0.0,
        'failures': (r['failures'] as num?)?.toDouble() ?? 0.0,
        'interruptions': (r['interruptions'] as num?)?.toDouble() ?? 0.0,
        'canceled': (r['canceled'] as num?)?.toInt() ?? 0,
        'consecutiveFailures': (r['consecutive_failures'] as num?)?.toInt() ?? 0,
        'recentAttempts': (r['recent_attempts'] as num?)?.toDouble() ?? 0.0,
        'recentSuccesses': (r['recent_successes'] as num?)?.toDouble() ?? 0.0,
        'recentFailures': (r['recent_failures'] as num?)?.toDouble() ?? 0.0,
        'recentInterruptions': (r['recent_interruptions'] as num?)?.toDouble() ?? 0.0,
        'recentLastStatsAt': (r['recent_last_stats_at'] as num?)?.toInt() ?? 0,
        'latencySamples': (r['latency_samples'] as num?)?.toInt() ?? 0,
        'latencyTotalMs': (r['latency_total_ms'] as num?)?.toDouble() ?? 0.0,
        'latencySamplesMs': samples,
        'lastAttemptAt': (r['last_attempt_at'] as num?)?.toInt() ?? 0,
        'lastStatsAt': (r['last_stats_at'] as num?)?.toInt() ?? 0,
        'cooldownUntil': (r['cooldown_until'] as num?)?.toInt() ?? 0,
      };
    }
    return out;
  }

  void saveSourceScore(String key, Map<String, dynamic> s) {
    final now = DateTime.now().millisecondsSinceEpoch;
    _cacheDb.execute(
      '''
      INSERT INTO source_scores (
        score_key, attempts, successes, failures, interruptions, canceled,
        consecutive_failures, recent_attempts, recent_successes, recent_failures,
        recent_interruptions, recent_last_stats_at, latency_samples,
        latency_total_ms, latency_samples_json, last_attempt_at, last_stats_at,
        cooldown_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(score_key) DO UPDATE SET
        attempts = excluded.attempts,
        successes = excluded.successes,
        failures = excluded.failures,
        interruptions = excluded.interruptions,
        canceled = excluded.canceled,
        consecutive_failures = excluded.consecutive_failures,
        recent_attempts = excluded.recent_attempts,
        recent_successes = excluded.recent_successes,
        recent_failures = excluded.recent_failures,
        recent_interruptions = excluded.recent_interruptions,
        recent_last_stats_at = excluded.recent_last_stats_at,
        latency_samples = excluded.latency_samples,
        latency_total_ms = excluded.latency_total_ms,
        latency_samples_json = excluded.latency_samples_json,
        last_attempt_at = excluded.last_attempt_at,
        last_stats_at = excluded.last_stats_at,
        cooldown_until = excluded.cooldown_until,
        updated_at = excluded.updated_at
      ''',
      [
        key,
        (s['attempts'] as num?)?.toDouble() ?? 0.0,
        (s['successes'] as num?)?.toDouble() ?? 0.0,
        (s['failures'] as num?)?.toDouble() ?? 0.0,
        (s['interruptions'] as num?)?.toDouble() ?? 0.0,
        (s['canceled'] as num?)?.toInt() ?? 0,
        (s['consecutiveFailures'] as num?)?.toInt() ?? 0,
        (s['recentAttempts'] as num?)?.toDouble() ?? 0.0,
        (s['recentSuccesses'] as num?)?.toDouble() ?? 0.0,
        (s['recentFailures'] as num?)?.toDouble() ?? 0.0,
        (s['recentInterruptions'] as num?)?.toDouble() ?? 0.0,
        (s['recentLastStatsAt'] as num?)?.toInt() ?? 0,
        (s['latencySamples'] as num?)?.toInt() ?? 0,
        (s['latencyTotalMs'] as num?)?.toDouble() ?? 0.0,
        jsonEncode(s['latencySamplesMs'] ?? const []),
        (s['lastAttemptAt'] as num?)?.toInt() ?? 0,
        (s['lastStatsAt'] as num?)?.toInt() ?? 0,
        (s['cooldownUntil'] as num?)?.toInt() ?? 0,
        now,
      ],
    );
  }

  // ---- Search History (`app.sqlite`) ----

  List<String> getSearchHistory({int limit = 20}) {
    final rows = _appDb.select(
      'SELECT keyword FROM search_history ORDER BY searched_at DESC LIMIT ?',
      [limit],
    );
    return rows.map((r) => r['keyword'].toString()).toList();
  }

  void addSearchHistory(String query) {
    final q = query.trim();
    if (q.isEmpty) return;
    _appDb.execute(
      '''
      INSERT INTO search_history (keyword, searched_at) VALUES (?, ?)
      ON CONFLICT(keyword) DO UPDATE SET searched_at = excluded.searched_at
      ''',
      [q, DateTime.now().millisecondsSinceEpoch],
    );
  }

  void clearSearchHistory() {
    _appDb.execute('DELETE FROM search_history');
  }

  // ---- Saved Platform Songlists (`app.sqlite`) ----

  static String _savedSonglistKey(String source, String id) => '$source::$id';

  List<SonglistSummary> getSavedSonglists() {
    final rows = _appDb.select(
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
    final rows = _appDb.select(
      'SELECT 1 FROM saved_songlists WHERE key = ? LIMIT 1',
      [_savedSonglistKey(source, id)],
    );
    return rows.isNotEmpty;
  }

  void saveSonglist(SonglistSummary item) {
    _appDb.execute(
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
    _appDb.execute(
      'DELETE FROM saved_songlists WHERE key = ?',
      [_savedSonglistKey(source, id)],
    );
  }

  // ---- Dislike Rules (`app.sqlite`) ----

  void addDislike(String fingerprint, {String? name, String? singer}) {
    final fp = fingerprint.trim();
    if (fp.isEmpty) return;
    final rawRule = (name != null && name.trim().isNotEmpty)
        ? '${name.trim()}@${(singer ?? '').trim()}'
        : fp;
    _appDb.execute(
      '''
      INSERT INTO dislike_rules (fingerprint, track_name, singer, raw_rule, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET
        track_name = COALESCE(excluded.track_name, dislike_rules.track_name),
        singer = COALESCE(excluded.singer, dislike_rules.singer),
        created_at = excluded.created_at
      ''',
      [fp, name, singer, rawRule, DateTime.now().millisecondsSinceEpoch],
    );
  }

  List<({String fingerprint, String? name, String? singer})> getDislikeList() {
    final rows = _appDb.select(
      'SELECT fingerprint, track_name, singer FROM dislike_rules ORDER BY created_at DESC',
    );
    return rows
        .map(
          (r) => (
            fingerprint: r['fingerprint'].toString(),
            name: r['track_name']?.toString(),
            singer: r['singer']?.toString(),
          ),
        )
        .toList();
  }

  // ---- Structured Roam Profile Tables (`roam_events`, `roam_weights`, `roam_recent`) ----

  void insertRoamEvent({
    required String fingerprint,
    required String trackKey,
    required String artist,
    required String eventType,
    double listenRatio = 0.0,
    List<String> tags = const <String>[],
    required int createdAt,
    int maxEvents = 500,
  }) {
    _appDb.execute(
      '''
      INSERT INTO roam_events (fingerprint, track_key, artist, event_type, listen_ratio, tags_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ''',
      [
        fingerprint,
        trackKey,
        artist,
        eventType,
        listenRatio,
        tags.isEmpty ? null : jsonEncode(tags),
        createdAt,
      ],
    );
    if (maxEvents > 0) {
      final countRows = _appDb.select('SELECT COUNT(*) AS c FROM roam_events');
      final count = (countRows.first['c'] as num).toInt();
      if (count > maxEvents) {
        _appDb.execute(
          '''
          DELETE FROM roam_events
          WHERE id NOT IN (
            SELECT id FROM roam_events ORDER BY id DESC LIMIT ?
          )
          ''',
          [maxEvents],
        );
      }
    }
  }

  List<Map<String, Object?>> getRoamEventRows({int limit = 500}) {
    final rows = _appDb.select(
      'SELECT fingerprint, track_key, artist, event_type, listen_ratio, tags_json, created_at FROM roam_events ORDER BY id ASC LIMIT ?',
      [limit],
    );
    return rows.map((r) => Map<String, Object?>.from(r)).toList();
  }

  void upsertRoamWeight({
    required String kind,
    required String itemKey,
    required double score,
    required int updatedAt,
  }) {
    _appDb.execute(
      '''
      INSERT INTO roam_weights (kind, item_key, score, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, item_key) DO UPDATE SET
        score = excluded.score,
        updated_at = excluded.updated_at
      ''',
      [kind, itemKey, score, updatedAt],
    );
  }

  ({double score, int updatedAt})? getRoamWeight(String kind, String itemKey) {
    final rows = _appDb.select(
      'SELECT score, updated_at FROM roam_weights WHERE kind = ? AND item_key = ? LIMIT 1',
      [kind, itemKey],
    );
    if (rows.isEmpty) return null;
    return (
      score: (rows.first['score'] as num).toDouble(),
      updatedAt: (rows.first['updated_at'] as num).toInt(),
    );
  }

  Map<String, ({double score, int updatedAt})> getRoamWeightsByKind(String kind) {
    final rows = _appDb.select(
      'SELECT item_key, score, updated_at FROM roam_weights WHERE kind = ? ORDER BY updated_at ASC',
      [kind],
    );
    return {
      for (final r in rows)
        r['item_key'].toString(): (
          score: (r['score'] as num).toDouble(),
          updatedAt: (r['updated_at'] as num).toInt(),
        ),
    };
  }

  void replaceRoamColdTags(List<String> tags, int nowMs) {
    _runAppTx(() {
      _appDb.execute("DELETE FROM roam_weights WHERE kind = 'cold_tag'");
      for (var i = 0; i < tags.length; i++) {
        final t = tags[i].trim();
        if (t.isEmpty) continue;
        _appDb.execute(
          '''
          INSERT OR REPLACE INTO roam_weights (kind, item_key, score, updated_at)
          VALUES ('cold_tag', ?, ?, ?)
          ''',
          [t, i.toDouble(), nowMs + i],
        );
      }
    });
  }

  List<String> getRoamColdTags() {
    final rows = _appDb.select(
      "SELECT item_key FROM roam_weights WHERE kind = 'cold_tag' ORDER BY score ASC, updated_at ASC",
    );
    return rows.map((r) => r['item_key'].toString()).toList();
  }

  void upsertRoamRecent(
    String fingerprint,
    int playedAt, {
    int maxEntries = 400,
    int trimTarget = 350,
  }) {
    if (fingerprint.isEmpty) return;
    _appDb.execute(
      '''
      INSERT INTO roam_recent (fingerprint, played_at)
      VALUES (?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET played_at = excluded.played_at
      ''',
      [fingerprint, playedAt],
    );
    final countRows = _appDb.select('SELECT COUNT(*) AS c FROM roam_recent');
    final count = (countRows.first['c'] as num).toInt();
    if (count > maxEntries) {
      _appDb.execute(
        '''
        DELETE FROM roam_recent
        WHERE fingerprint NOT IN (
          SELECT fingerprint FROM roam_recent ORDER BY played_at DESC LIMIT ?
        )
        ''',
        [trimTarget],
      );
    }
  }

  Map<String, int> getRoamRecentMap() {
    final rows = _appDb.select('SELECT fingerprint, played_at FROM roam_recent');
    return {
      for (final r in rows)
        r['fingerprint'].toString(): (r['played_at'] as num).toInt(),
    };
  }

  void clearRoamProfileTables() {
    _runAppTx(() {
      _appDb.execute('DELETE FROM roam_events');
      _appDb.execute('DELETE FROM roam_weights');
      _appDb.execute('DELETE FROM roam_recent');
    });
  }

  // ---- Roam Graph Cache (`cache.sqlite`) ----

  ({String payloadJson, int updatedAt})? getRoamGraphCacheEntry(
    String bucket,
    String entryKey,
  ) {
    final rows = _cacheDb.select(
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
    int? expiresAt,
  }) {
    final exp = expiresAt ?? (updatedAt + 14 * 24 * 60 * 60 * 1000);
    _cacheDb.execute(
      '''
      INSERT OR REPLACE INTO roam_graph_cache (bucket, entry_key, payload_json, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ''',
      [bucket, entryKey, payloadJson, exp, updatedAt],
    );
    if (maxEntries >= 0) {
      final countRows = _cacheDb.select(
        'SELECT COUNT(*) AS c FROM roam_graph_cache WHERE bucket = ?',
        [bucket],
      );
      final count = (countRows.first['c'] as num).toInt();
      if (count > maxEntries) {
        _cacheDb.execute(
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
    _cacheDb.execute(
      'DELETE FROM roam_graph_cache WHERE bucket = ? AND entry_key = ?',
      [bucket, entryKey],
    );
  }

  void pruneRoamGraphCache({
    required int nowMs,
    required int mappingTtlMs,
    required int graphTtlMs,
  }) {
    _cacheDb.execute(
      "DELETE FROM roam_graph_cache WHERE bucket = 'wy_mapping' AND updated_at <= ?",
      [nowMs - mappingTtlMs],
    );
    _cacheDb.execute(
      "DELETE FROM roam_graph_cache WHERE bucket != 'wy_mapping' AND updated_at <= ?",
      [nowMs - graphTtlMs],
    );
  }

  // ---- Diagnostic Logs (`cache.sqlite`, batched prune every 50 writes) ----

  void appendLog(String level, String message, {String tag = 'app'}) {
    _cacheDb.execute(
      'INSERT INTO app_logs (level, tag, message, created_at) VALUES (?, ?, ?, ?)',
      [level, tag, message, DateTime.now().millisecondsSinceEpoch],
    );
    _logWritesSincePrune++;
    if (_logWritesSincePrune >= logPruneBatchThreshold) {
      _logWritesSincePrune = 0;
      pruneLogs();
    }
  }

  void pruneLogs({int maxRows = maxRetainedLogs}) {
    _cacheDb.execute(
      '''
      DELETE FROM app_logs WHERE id NOT IN (
        SELECT id FROM app_logs ORDER BY id DESC LIMIT ?
      )
      ''',
      [maxRows],
    );
  }

  List<Map<String, dynamic>> getRecentLogs({int limit = 150}) {
    final rows = _cacheDb.select(
      'SELECT created_at, level, tag, message FROM app_logs ORDER BY id DESC LIMIT ?',
      [limit],
    );
    return rows
        .map(
          (r) => <String, dynamic>{
            'time': (r['created_at'] as num).toInt(),
            'level': r['level'].toString(),
            'tag': r['tag']?.toString() ?? 'app',
            'message': r['message'].toString(),
          },
        )
        .toList();
  }

  void clearLogs() {
    _logWritesSincePrune = 0;
    _cacheDb.execute('DELETE FROM app_logs');
  }

  void close() {
    _appDb.close();
    _cacheDb.close();
  }
}
