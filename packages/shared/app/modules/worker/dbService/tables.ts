import { APP_DB_NAME, CACHE_DB_NAME } from '@koda/common/constants'
import { CONTRACT_CONSTANTS } from '@koda/common/generatedConstants'

export { APP_DB_NAME, CACHE_DB_NAME }

export const DB_SCHEMA_VERSION = CONTRACT_CONSTANTS.dbSchemaVersion
export const DB_VERSION = String(DB_SCHEMA_VERSION)
export const DEFAULT_ACCOUNT_ID = '__default__'
export const SYSTEM_ACCOUNT_ID = '__system__'
export const DB_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Canonical Greenfield SQLite v1 Schema for `app.db` (per packages/shared/contracts/schema-v1.md).
 * Multi-account tables carry `account_id TEXT NOT NULL`; Desktop uses `'__default__'`.
 * Shared `tracks` table MUST NOT use ON DELETE CASCADE in any direction that drops shared track rows.
 */
export const APP_DB_DDL: ReadonlyArray<string> = [
  // 2.1 tracks (Shared Canonical Track Store)
  `CREATE TABLE IF NOT EXISTS "tracks" (
    "track_key"          TEXT PRIMARY KEY,
    "platform"           TEXT NOT NULL CHECK ("platform" IN ('wy', 'tx', 'kg', 'kw', 'mg')),
    "platform_ref_json"  TEXT NOT NULL,
    "name"               TEXT NOT NULL,
    "singer"             TEXT NOT NULL,
    "album_name"         TEXT NOT NULL DEFAULT '',
    "duration_ms"        INTEGER,
    "cover_url"          TEXT,
    "year"               INTEGER,
    "track_no"           INTEGER,
    "disc_no"            INTEGER,
    "qualities_json"     TEXT NOT NULL DEFAULT '{}',
    "is_preview"         INTEGER NOT NULL DEFAULT 0 CHECK ("is_preview" IN (0, 1)),
    "created_at"         INTEGER NOT NULL,
    "updated_at"         INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_tracks_platform" ON "tracks" ("platform");`,
  `CREATE INDEX IF NOT EXISTS "idx_tracks_updated_at" ON "tracks" ("updated_at");`,

  // 2.2 playlists & playlist_tracks
  `CREATE TABLE IF NOT EXISTS "playlists" (
    "account_id"   TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "id"           TEXT NOT NULL,
    "kind"         TEXT NOT NULL CHECK ("kind" IN ('system', 'user', 'online')),
    "parent_id"    TEXT,
    "name"         TEXT NOT NULL,
    "description"  TEXT NOT NULL DEFAULT '',
    "cover_url"    TEXT,
    "sort_order"   REAL NOT NULL DEFAULT 0.0,
    "play_count"   INTEGER NOT NULL DEFAULT 0,
    "sync_json"    TEXT,
    "created_at"   INTEGER NOT NULL,
    "updated_at"   INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "id")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_playlists_order" ON "playlists" ("account_id", "kind", "sort_order");`,

  `CREATE TABLE IF NOT EXISTS "playlist_tracks" (
    "account_id"   TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "playlist_id"  TEXT NOT NULL,
    "track_key"    TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "position"     REAL NOT NULL,
    "added_at"     INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "playlist_id", "track_key"),
    FOREIGN KEY ("account_id", "playlist_id") REFERENCES "playlists"("account_id", "id") ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_playlist_tracks_order" ON "playlist_tracks" ("account_id", "playlist_id", "position");`,
  `CREATE INDEX IF NOT EXISTS "idx_playlist_tracks_track" ON "playlist_tracks" ("track_key");`,

  // 2.3 queue_items, player_state, & play_history (NO played column in queue_items)
  `CREATE TABLE IF NOT EXISTS "queue_items" (
    "account_id"   TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "item_id"      TEXT NOT NULL,
    "bucket"       TEXT NOT NULL CHECK ("bucket" IN ('main', 'up_next')),
    "position"     REAL NOT NULL,
    "track_key"    TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "origin_kind"  TEXT CHECK (
      "origin_kind" IS NULL OR
      "origin_kind" IN ('library', 'online_playlist', 'chart', 'search', 'roam', 'download', 'manual')
    ),
    "origin_id"    TEXT,
    "added_at"     INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "item_id")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_queue_items_bucket_order" ON "queue_items" ("account_id", "bucket", "position");`,
  `CREATE INDEX IF NOT EXISTS "idx_queue_items_track" ON "queue_items" ("track_key");`,

  `CREATE TABLE IF NOT EXISTS "player_state" (
    "account_id"          TEXT PRIMARY KEY DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "current_item_id"     TEXT,
    "current_track_key"   TEXT REFERENCES "tracks"("track_key"),
    "origin_json"         TEXT,
    "shuffle_order_json"  TEXT,
    "position_ms"         INTEGER NOT NULL DEFAULT 0,
    "duration_ms"         INTEGER NOT NULL DEFAULT 0,
    "history_index"       INTEGER NOT NULL DEFAULT -1,
    "last_track_key"      TEXT,
    "is_linked_list"      INTEGER NOT NULL DEFAULT 0 CHECK ("is_linked_list" IN (0, 1)),
    "total_play_count"    INTEGER NOT NULL DEFAULT 0,
    "total_listen_sec"    INTEGER NOT NULL DEFAULT 0,
    "updated_at"          INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS "play_history" (
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "id"          INTEGER PRIMARY KEY AUTOINCREMENT,
    "item_id"     TEXT,
    "track_key"   TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "played_at"   INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_play_history_recent" ON "play_history" ("account_id", "played_at" DESC);`,
  `CREATE INDEX IF NOT EXISTS "idx_play_history_track" ON "play_history" ("track_key");`,

  // 2.4 user_lyrics (4-Column Unified Schema, supporting edited & downloaded kinds independently)
  `CREATE TABLE IF NOT EXISTS "user_lyrics" (
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "track_key"   TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "kind"        TEXT NOT NULL DEFAULT 'edited' CHECK ("kind" IN ('edited', 'downloaded')),
    "lyric"       TEXT NOT NULL,
    "tlyric"      TEXT,
    "rlyric"      TEXT,
    "awlyric"     TEXT,
    "updated_at"  INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "track_key", "kind")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_user_lyrics_track" ON "user_lyrics" ("track_key");`,

  // 2.5 dislike_rules & search_history
  `CREATE TABLE IF NOT EXISTS "dislike_rules" (
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "id"          INTEGER PRIMARY KEY AUTOINCREMENT,
    "match_kind"  TEXT NOT NULL DEFAULT 'track' CHECK ("match_kind" IN ('track', 'title', 'singer')),
    "track_name"  TEXT,
    "singer"      TEXT,
    "raw_rule"    TEXT NOT NULL,
    "created_at"  INTEGER NOT NULL,
    UNIQUE ("account_id", "raw_rule")
  );`,

  `CREATE TABLE IF NOT EXISTS "search_history" (
    "account_id"   TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "keyword"      TEXT NOT NULL,
    "searched_at"  INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "keyword")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_search_history_recent" ON "search_history" ("account_id", "searched_at" DESC);`,

  // 2.6 Offline Downloads (Normalized v2 + Transactional asset_pool_refs)
  `CREATE TABLE IF NOT EXISTS "downloaded_tracks" (
    "account_id"         TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "track_key"          TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "is_single"          INTEGER NOT NULL DEFAULT 0 CHECK ("is_single" IN (0, 1)),
    "requested_quality"  TEXT NOT NULL,
    "actual_quality"     TEXT NOT NULL,
    "audio_file_key"     TEXT NOT NULL,
    "audio_ext"          TEXT NOT NULL,
    "audio_size_bytes"   INTEGER NOT NULL DEFAULT 0,
    "cover_file_key"     TEXT,
    "cover_size_bytes"   INTEGER NOT NULL DEFAULT 0,
    "has_lyric"          INTEGER NOT NULL DEFAULT 0 CHECK ("has_lyric" IN (0, 1)),
    "single_added_at"    INTEGER,
    "downloaded_at"      INTEGER NOT NULL,
    "updated_at"         INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "track_key")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_downloaded_tracks_single" ON "downloaded_tracks" ("account_id", "is_single", "single_added_at" DESC);`,
  `CREATE INDEX IF NOT EXISTS "idx_downloaded_tracks_track" ON "downloaded_tracks" ("track_key");`,
  `CREATE INDEX IF NOT EXISTS "idx_downloaded_tracks_audio_file" ON "downloaded_tracks" ("account_id", "audio_file_key");`,
  `CREATE INDEX IF NOT EXISTS "idx_downloaded_tracks_cover_file" ON "downloaded_tracks" ("account_id", "cover_file_key");`,

  `CREATE TABLE IF NOT EXISTS "download_collections" (
    "account_id"         TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "collection_id"      TEXT NOT NULL,
    "kind"               TEXT NOT NULL CHECK ("kind" IN ('user', 'online', 'chart')),
    "source_list_id"     TEXT NOT NULL,
    "source_platform"    TEXT,
    "name"               TEXT NOT NULL,
    "author"             TEXT,
    "description"        TEXT,
    "cover_file_key"     TEXT,
    "cover_url"          TEXT,
    "preferred_quality"  TEXT NOT NULL,
    "auto_sync"          INTEGER NOT NULL DEFAULT 0 CHECK ("auto_sync" IN (0, 1)),
    "total_count"        INTEGER NOT NULL DEFAULT 0,
    "created_at"         INTEGER NOT NULL,
    "updated_at"         INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "collection_id")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_download_collections_autosync" ON "download_collections" ("account_id", "kind", "source_list_id", "auto_sync");`,
  `CREATE INDEX IF NOT EXISTS "idx_download_collections_updated" ON "download_collections" ("account_id", "updated_at" DESC);`,
  `CREATE INDEX IF NOT EXISTS "idx_download_collections_cover_file" ON "download_collections" ("account_id", "cover_file_key");`,

  `CREATE TABLE IF NOT EXISTS "download_collection_tracks" (
    "account_id"     TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "collection_id"  TEXT NOT NULL,
    "track_key"      TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "position"       REAL NOT NULL,
    "status"         TEXT NOT NULL CHECK ("status" IN ('queued', 'downloading', 'completed', 'failed')),
    "added_at"       INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "collection_id", "track_key"),
    FOREIGN KEY ("account_id", "collection_id") REFERENCES "download_collections"("account_id", "collection_id") ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_download_collection_tracks_order" ON "download_collection_tracks" ("account_id", "collection_id", "position");`,
  `CREATE INDEX IF NOT EXISTS "idx_download_collection_tracks_track" ON "download_collection_tracks" ("track_key");`,

  `CREATE TABLE IF NOT EXISTS "download_tasks" (
    "account_id"         TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "task_id"            TEXT NOT NULL,
    "track_key"          TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "requested_quality"  TEXT NOT NULL,
    "target_single"      INTEGER NOT NULL DEFAULT 0 CHECK ("target_single" IN (0, 1)),
    "status"             TEXT NOT NULL CHECK ("status" IN ('queued', 'resolving', 'downloading', 'paused', 'waiting_wifi', 'failed')),
    "progress_bytes"     INTEGER NOT NULL DEFAULT 0,
    "total_bytes"        INTEGER NOT NULL DEFAULT 0,
    "error_message"      TEXT,
    "retry_count"        INTEGER NOT NULL DEFAULT 0,
    "allow_cellular"     INTEGER NOT NULL DEFAULT 1 CHECK ("allow_cellular" IN (0, 1)),
    "created_at"         INTEGER NOT NULL,
    "updated_at"         INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "task_id"),
    UNIQUE ("account_id", "track_key")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_download_tasks_status" ON "download_tasks" ("account_id", "status", "created_at");`,

  `CREATE TABLE IF NOT EXISTS "download_task_targets" (
    "account_id"     TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "task_id"        TEXT NOT NULL,
    "collection_id"  TEXT NOT NULL,
    PRIMARY KEY ("account_id", "task_id", "collection_id"),
    FOREIGN KEY ("account_id", "task_id") REFERENCES "download_tasks"("account_id", "task_id") ON DELETE CASCADE,
    FOREIGN KEY ("account_id", "collection_id") REFERENCES "download_collections"("account_id", "collection_id") ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_download_task_targets_col" ON "download_task_targets" ("account_id", "collection_id");`,

  `CREATE TABLE IF NOT EXISTS "asset_pool_refs" (
    "kind"        TEXT NOT NULL CHECK ("kind" IN ('audio', 'cover')),
    "file_key"    TEXT NOT NULL,
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "track_key"   TEXT NOT NULL DEFAULT '',
    "size_bytes"  INTEGER NOT NULL DEFAULT 0,
    "created_at"  INTEGER NOT NULL,
    PRIMARY KEY ("kind", "file_key", "account_id", "track_key")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_asset_pool_refs_file" ON "asset_pool_refs" ("kind", "file_key");`,

  // 2.7 Listening Stats & Roam Profile
  `CREATE TABLE IF NOT EXISTS "track_play_stats_monthly" (
    "account_id"      TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "month"           TEXT NOT NULL,
    "track_key"       TEXT NOT NULL REFERENCES "tracks"("track_key"),
    "play_count"      INTEGER NOT NULL DEFAULT 0,
    "total_seconds"   INTEGER NOT NULL DEFAULT 0,
    "last_played_at"  INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "month", "track_key")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_monthly_stats_rank" ON "track_play_stats_monthly" ("account_id", "month", "play_count" DESC, "total_seconds" DESC);`,

  `CREATE TABLE IF NOT EXISTS "roam_events" (
    "account_id"    TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "id"            INTEGER PRIMARY KEY AUTOINCREMENT,
    "fingerprint"   TEXT NOT NULL,
    "track_key"     TEXT NOT NULL,
    "event_type"    TEXT NOT NULL CHECK ("event_type" IN ('complete', 'skip_early', 'skip_mid', 'like', 'dislike', 'play_error')),
    "listen_ratio"  REAL NOT NULL,
    "tags_json"     TEXT,
    "created_at"    INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_roam_events_recent" ON "roam_events" ("account_id", "created_at" DESC);`,
  `CREATE INDEX IF NOT EXISTS "idx_roam_events_fp" ON "roam_events" ("account_id", "fingerprint");`,

  `CREATE TABLE IF NOT EXISTS "roam_weights" (
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "kind"        TEXT NOT NULL CHECK ("kind" IN ('tag', 'artist', 'recent', 'cold_tag')),
    "item_key"    TEXT NOT NULL,
    "score"       REAL NOT NULL DEFAULT 0.0,
    "extra_json"  TEXT,
    "updated_at"  INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "kind", "item_key")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_roam_weights_updated" ON "roam_weights" ("account_id", "kind", "updated_at" DESC);`,

  // 2.8 Account KV & Auth Sessions
  `CREATE TABLE IF NOT EXISTS "account_kv" (
    "account_id"  TEXT NOT NULL DEFAULT '${DEFAULT_ACCOUNT_ID}',
    "namespace"   TEXT NOT NULL,
    "key"         TEXT NOT NULL,
    "value_json"  TEXT NOT NULL,
    "updated_at"  INTEGER NOT NULL,
    PRIMARY KEY ("account_id", "namespace", "key")
  );`,

  `CREATE TABLE IF NOT EXISTS "auth_sessions" (
    "client_id"       TEXT PRIMARY KEY,
    "account_id"      TEXT NOT NULL,
    "user_agent"      TEXT NOT NULL DEFAULT '',
    "ip"              TEXT NOT NULL DEFAULT '',
    "created_at"      INTEGER NOT NULL,
    "last_active_at"  INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_auth_sessions_account" ON "auth_sessions" ("account_id", "last_active_at" DESC);`,
  `CREATE INDEX IF NOT EXISTS "idx_auth_sessions_active" ON "auth_sessions" ("last_active_at" ASC);`,
]

/**
 * Canonical Greenfield SQLite v1 Schema for `cache.db` (per packages/shared/contracts/schema-v1.md).
 * Ephemeral / rebuildable global caches; excluded from backups and recreated automatically on corruption.
 */
export const CACHE_DB_DDL: ReadonlyArray<string> = [
  `CREATE TABLE IF NOT EXISTS "cached_lyrics" (
    "track_key"       TEXT PRIMARY KEY,
    "lyric"           TEXT NOT NULL,
    "tlyric"          TEXT,
    "rlyric"          TEXT,
    "awlyric"         TEXT,
    "updated_at"      INTEGER NOT NULL,
    "last_access_at"  INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_cached_lyrics_lru" ON "cached_lyrics" ("last_access_at");`,

  `CREATE TABLE IF NOT EXISTS "music_url_cache" (
    "track_key"   TEXT NOT NULL,
    "quality"     TEXT NOT NULL,
    "url"         TEXT NOT NULL,
    "expires_at"  INTEGER,
    "updated_at"  INTEGER NOT NULL,
    PRIMARY KEY ("track_key", "quality")
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_music_url_cache_updated" ON "music_url_cache" ("updated_at");`,

  `CREATE TABLE IF NOT EXISTS "audio_cache_entries" (
    "cache_key"       TEXT PRIMARY KEY,
    "track_key"       TEXT,
    "platform"        TEXT,
    "quality"         TEXT,
    "ext"             TEXT NOT NULL,
    "file_path"       TEXT NOT NULL,
    "size_bytes"      INTEGER NOT NULL DEFAULT 0,
    "status"          TEXT NOT NULL CHECK ("status" IN ('partial', 'complete', 'failed')),
    "last_access_at"  INTEGER NOT NULL,
    "created_at"      INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_audio_cache_track" ON "audio_cache_entries" ("track_key");`,
  `CREATE INDEX IF NOT EXISTS "idx_audio_cache_lru" ON "audio_cache_entries" ("status", "last_access_at");`,

  `CREATE TABLE IF NOT EXISTS "track_cache_meta" (
    "track_key"       TEXT PRIMARY KEY,
    "platform"        TEXT NOT NULL,
    "name"            TEXT NOT NULL DEFAULT '',
    "singer"          TEXT NOT NULL DEFAULT '',
    "cover_url"       TEXT,
    "has_lyric"       INTEGER NOT NULL DEFAULT 0 CHECK ("has_lyric" IN (0, 1)),
    "created_at"      INTEGER NOT NULL,
    "last_access_at"  INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_track_cache_meta_lru" ON "track_cache_meta" ("last_access_at");`,

  `CREATE TABLE IF NOT EXISTS "track_hot_comments" (
    "track_key"       TEXT PRIMARY KEY,
    "comments_json"   TEXT NOT NULL,
    "total_count"     INTEGER NOT NULL DEFAULT 0,
    "is_aggregated"   INTEGER NOT NULL DEFAULT 0 CHECK ("is_aggregated" IN (0, 1)),
    "updated_at"      INTEGER NOT NULL,
    "last_access_at"  INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_track_hot_comments_lru" ON "track_hot_comments" ("last_access_at");`,

  `CREATE TABLE IF NOT EXISTS "source_scores" (
    "score_key"              TEXT PRIMARY KEY,
    "attempts"               INTEGER NOT NULL DEFAULT 0,
    "successes"              INTEGER NOT NULL DEFAULT 0,
    "failures"               INTEGER NOT NULL DEFAULT 0,
    "interruptions"          INTEGER NOT NULL DEFAULT 0,
    "canceled"               INTEGER NOT NULL DEFAULT 0,
    "consecutive_failures"   INTEGER NOT NULL DEFAULT 0,
    "recent_attempts"        REAL NOT NULL DEFAULT 0.0,
    "recent_successes"       REAL NOT NULL DEFAULT 0.0,
    "recent_failures"        REAL NOT NULL DEFAULT 0.0,
    "recent_interruptions"   REAL NOT NULL DEFAULT 0.0,
    "recent_last_stats_at"   INTEGER NOT NULL DEFAULT 0,
    "latency_samples"        INTEGER NOT NULL DEFAULT 0,
    "latency_total_ms"       REAL NOT NULL DEFAULT 0.0,
    "latency_samples_json"   TEXT NOT NULL DEFAULT '[]',
    "last_attempt_at"        INTEGER NOT NULL DEFAULT 0,
    "last_stats_at"          INTEGER NOT NULL DEFAULT 0,
    "cooldown_until"         INTEGER NOT NULL DEFAULT 0,
    "updated_at"             INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS "roam_graph_cache" (
    "cache_key"     TEXT PRIMARY KEY,
    "kind"          TEXT NOT NULL CHECK ("kind" IN ('wy_map', 'simi_playlists', 'playlist_ids', 'simi_songs', 'artist_top')),
    "payload_json"  TEXT NOT NULL,
    "expires_at"    INTEGER NOT NULL,
    "updated_at"    INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_roam_graph_cache_exp" ON "roam_graph_cache" ("expires_at");`,

  `CREATE TABLE IF NOT EXISTS "catalog_snapshots" (
    "snapshot_key"  TEXT PRIMARY KEY,
    "payload_json"  TEXT NOT NULL,
    "expires_at"    INTEGER NOT NULL,
    "updated_at"    INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_catalog_snapshots_exp" ON "catalog_snapshots" ("expires_at");`,

  `CREATE TABLE IF NOT EXISTS "app_logs" (
    "id"          INTEGER PRIMARY KEY AUTOINCREMENT,
    "level"       TEXT NOT NULL,
    "tag"         TEXT NOT NULL,
    "message"     TEXT NOT NULL,
    "created_at"  INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS "idx_app_logs_created" ON "app_logs" ("created_at" DESC);`,
]

export const APP_DB_SCHEMA_SQL = APP_DB_DDL.join('\n')
export const CACHE_DB_SCHEMA_SQL = CACHE_DB_DDL.join('\n')
