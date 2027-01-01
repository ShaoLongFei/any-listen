import { dbPrepareCache, getCacheDB } from '../../db'

export interface AudioCacheEntryRow {
  cache_key: string
  track_key: string | null
  platform: string | null
  quality: string | null
  ext: string
  file_path: string
  size_bytes: number
  status: 'partial' | 'complete' | 'failed'
  last_access_at: number
  created_at: number
}

export interface TrackCacheMetaRow {
  track_key: string
  platform: string
  name: string
  singer: string
  cover_url: string | null
  has_lyric: number
  created_at: number
  last_access_at: number
}

export interface TrackHotCommentsRow {
  track_key: string
  comments_json: string
  total_count: number
  is_aggregated: number
  updated_at: number
  last_access_at: number
}

export interface SourceScoreRow {
  score_key: string
  attempts: number
  successes: number
  failures: number
  interruptions: number
  canceled: number
  consecutive_failures: number
  recent_attempts: number
  recent_successes: number
  recent_failures: number
  recent_interruptions: number
  recent_last_stats_at: number
  latency_samples: number
  latency_total_ms: number
  latency_samples_json: string
  last_attempt_at: number
  last_stats_at: number
  cooldown_until: number
  updated_at: number
}

export type RoamGraphCacheKind = 'wy_map' | 'simi_playlists' | 'playlist_ids' | 'simi_songs' | 'artist_top'

export interface RoamGraphCacheRow {
  cache_key: string
  kind: RoamGraphCacheKind
  payload_json: string
  expires_at: number
  updated_at: number
}

// ============================================================================
// 1. audio_cache_entries (replaces shared-audio-index.json)
// ============================================================================

export const cacheAudioList = (): AudioCacheEntryRow[] => {
  return dbPrepareCache<[], AudioCacheEntryRow>(
    'SELECT * FROM "audio_cache_entries" ORDER BY "last_access_at" DESC'
  ).all()
}

export const cacheAudioGet = (cacheKey: string): AudioCacheEntryRow | null => {
  return (
    dbPrepareCache<[string], AudioCacheEntryRow>(
      'SELECT * FROM "audio_cache_entries" WHERE "cache_key" = ?'
    ).get(cacheKey) ?? null
  )
}

export const cacheAudioUpsert = (entry: AudioCacheEntryRow): void => {
  dbPrepareCache<AudioCacheEntryRow, unknown>(
    `INSERT INTO "audio_cache_entries" (
       "cache_key", "track_key", "platform", "quality", "ext",
       "file_path", "size_bytes", "status", "last_access_at", "created_at"
     ) VALUES (
       @cache_key, @track_key, @platform, @quality, @ext,
       @file_path, @size_bytes, @status, @last_access_at, @created_at
     )
     ON CONFLICT("cache_key") DO UPDATE SET
       "track_key" = COALESCE(excluded."track_key", "audio_cache_entries"."track_key"),
       "platform" = COALESCE(excluded."platform", "audio_cache_entries"."platform"),
       "quality" = COALESCE(excluded."quality", "audio_cache_entries"."quality"),
       "ext" = excluded."ext",
       "file_path" = excluded."file_path",
       "size_bytes" = excluded."size_bytes",
       "status" = excluded."status",
       "last_access_at" = excluded."last_access_at"`
  ).run(entry)
}

export const cacheAudioTouch = (cacheKey: string, lastAccessAt = Date.now()): void => {
  dbPrepareCache<{ cache_key: string; last_access_at: number }, unknown>(
    `UPDATE "audio_cache_entries" SET "last_access_at" = @last_access_at WHERE "cache_key" = @cache_key`
  ).run({ cache_key: cacheKey, last_access_at: lastAccessAt })
}

export const cacheAudioDelete = (cacheKey: string): void => {
  dbPrepareCache<[string], unknown>('DELETE FROM "audio_cache_entries" WHERE "cache_key" = ?').run(cacheKey)
}

export const cacheAudioDeleteMany = (cacheKeys: string[]): void => {
  if (!cacheKeys.length) return
  const del = dbPrepareCache<[string], unknown>('DELETE FROM "audio_cache_entries" WHERE "cache_key" = ?')
  getCacheDB().transaction(() => {
    for (const key of cacheKeys) del.run(key)
  })()
}

export const cacheAudioClear = (): void => {
  dbPrepareCache<[], unknown>('DELETE FROM "audio_cache_entries"').run()
}

// ============================================================================
// 2. track_cache_meta & track_hot_comments (split to prevent read write-amplification)
// ============================================================================

export const cacheTrackLoadAllMeta = (): TrackCacheMetaRow[] => {
  return dbPrepareCache<[], TrackCacheMetaRow>(
    'SELECT * FROM "track_cache_meta" ORDER BY "last_access_at" DESC'
  ).all()
}

export const cacheTrackGetMeta = (trackKey: string): TrackCacheMetaRow | null => {
  return (
    dbPrepareCache<[string], TrackCacheMetaRow>(
      'SELECT * FROM "track_cache_meta" WHERE "track_key" = ?'
    ).get(trackKey) ?? null
  )
}

export const cacheTrackUpsertMeta = (row: TrackCacheMetaRow): void => {
  dbPrepareCache<TrackCacheMetaRow, unknown>(
    `INSERT INTO "track_cache_meta" (
       "track_key", "platform", "name", "singer", "cover_url", "has_lyric", "created_at", "last_access_at"
     ) VALUES (
       @track_key, @platform, @name, @singer, @cover_url, @has_lyric, @created_at, @last_access_at
     )
     ON CONFLICT("track_key") DO UPDATE SET
       "platform" = CASE WHEN excluded."platform" <> '' THEN excluded."platform" ELSE "track_cache_meta"."platform" END,
       "name" = CASE WHEN excluded."name" <> '' THEN excluded."name" ELSE "track_cache_meta"."name" END,
       "singer" = CASE WHEN excluded."singer" <> '' THEN excluded."singer" ELSE "track_cache_meta"."singer" END,
       "cover_url" = COALESCE(NULLIF(excluded."cover_url", ''), "track_cache_meta"."cover_url"),
       "has_lyric" = MAX("track_cache_meta"."has_lyric", excluded."has_lyric"),
       "last_access_at" = excluded."last_access_at"`
  ).run(row)
}

export const cacheTrackTouchMeta = (trackKey: string, lastAccessAt = Date.now()): void => {
  dbPrepareCache<{ track_key: string; last_access_at: number }, unknown>(
    `UPDATE "track_cache_meta" SET "last_access_at" = @last_access_at WHERE "track_key" = @track_key`
  ).run({ track_key: trackKey, last_access_at: lastAccessAt })
}

export const cacheTrackGetComments = (trackKey: string): TrackHotCommentsRow | null => {
  return (
    dbPrepareCache<[string], TrackHotCommentsRow>(
      'SELECT * FROM "track_hot_comments" WHERE "track_key" = ?'
    ).get(trackKey) ?? null
  )
}

export const cacheTrackLoadAllComments = (): TrackHotCommentsRow[] => {
  return dbPrepareCache<[], TrackHotCommentsRow>(
    'SELECT * FROM "track_hot_comments" ORDER BY "last_access_at" DESC'
  ).all()
}

export const cacheTrackUpsertComments = (row: TrackHotCommentsRow): void => {
  dbPrepareCache<TrackHotCommentsRow, unknown>(
    `INSERT INTO "track_hot_comments" (
       "track_key", "comments_json", "total_count", "is_aggregated", "updated_at", "last_access_at"
     ) VALUES (
       @track_key, @comments_json, @total_count, @is_aggregated, @updated_at, @last_access_at
     )
     ON CONFLICT("track_key") DO UPDATE SET
       "comments_json" = excluded."comments_json",
       "total_count" = excluded."total_count",
       "is_aggregated" = excluded."is_aggregated",
       "updated_at" = excluded."updated_at",
       "last_access_at" = excluded."last_access_at"`
  ).run(row)
}

export const cacheTrackDelete = (trackKeys: string[]): void => {
  if (!trackKeys.length) return
  const delMeta = dbPrepareCache<[string], unknown>('DELETE FROM "track_cache_meta" WHERE "track_key" = ?')
  const delComments = dbPrepareCache<[string], unknown>('DELETE FROM "track_hot_comments" WHERE "track_key" = ?')
  getCacheDB().transaction(() => {
    for (const key of trackKeys) {
      delMeta.run(key)
      delComments.run(key)
    }
  })()
}

export const cacheTrackPruneExpired = (cutoff: number): string[] => {
  const expiredRows = dbPrepareCache<[number], { track_key: string }>(
    'SELECT "track_key" FROM "track_cache_meta" WHERE "last_access_at" < ?'
  ).all(cutoff)
  const keys = expiredRows.map((r) => r.track_key)
  getCacheDB().transaction(() => {
    dbPrepareCache<[number], unknown>('DELETE FROM "track_cache_meta" WHERE "last_access_at" < ?').run(cutoff)
    dbPrepareCache<[number], unknown>('DELETE FROM "track_hot_comments" WHERE "last_access_at" < ?').run(cutoff)
  })()
  return keys
}

export const cacheTrackClear = (): void => {
  getCacheDB().transaction(() => {
    dbPrepareCache<[], unknown>('DELETE FROM "track_cache_meta"').run()
    dbPrepareCache<[], unknown>('DELETE FROM "track_hot_comments"').run()
  })()
}

// ============================================================================
// 3. source_scores (replaces source-scores.json)
// ============================================================================

export const cacheSourceScoreLoadAll = (): SourceScoreRow[] => {
  return dbPrepareCache<[], SourceScoreRow>('SELECT * FROM "source_scores"').all()
}

export const cacheSourceScoreUpsert = (row: SourceScoreRow): void => {
  dbPrepareCache<SourceScoreRow, unknown>(
    `INSERT INTO "source_scores" (
       "score_key", "attempts", "successes", "failures", "interruptions", "canceled",
       "consecutive_failures", "recent_attempts", "recent_successes", "recent_failures",
       "recent_interruptions", "recent_last_stats_at", "latency_samples", "latency_total_ms",
       "latency_samples_json", "last_attempt_at", "last_stats_at", "cooldown_until", "updated_at"
     ) VALUES (
       @score_key, @attempts, @successes, @failures, @interruptions, @canceled,
       @consecutive_failures, @recent_attempts, @recent_successes, @recent_failures,
       @recent_interruptions, @recent_last_stats_at, @latency_samples, @latency_total_ms,
       @latency_samples_json, @last_attempt_at, @last_stats_at, @cooldown_until, @updated_at
     )
     ON CONFLICT("score_key") DO UPDATE SET
       "attempts" = excluded."attempts",
       "successes" = excluded."successes",
       "failures" = excluded."failures",
       "interruptions" = excluded."interruptions",
       "canceled" = excluded."canceled",
       "consecutive_failures" = excluded."consecutive_failures",
       "recent_attempts" = excluded."recent_attempts",
       "recent_successes" = excluded."recent_successes",
       "recent_failures" = excluded."recent_failures",
       "recent_interruptions" = excluded."recent_interruptions",
       "recent_last_stats_at" = excluded."recent_last_stats_at",
       "latency_samples" = excluded."latency_samples",
       "latency_total_ms" = excluded."latency_total_ms",
       "latency_samples_json" = excluded."latency_samples_json",
       "last_attempt_at" = excluded."last_attempt_at",
       "last_stats_at" = excluded."last_stats_at",
       "cooldown_until" = excluded."cooldown_until",
       "updated_at" = excluded."updated_at"`
  ).run(row)
}

export const cacheSourceScoreReplaceAll = (rows: SourceScoreRow[]): void => {
  const db = getCacheDB()
  db.transaction(() => {
    dbPrepareCache<[], unknown>('DELETE FROM "source_scores"').run()
    for (const row of rows) {
      cacheSourceScoreUpsert(row)
    }
  })()
}

export const cacheSourceScoreClear = (): void => {
  dbPrepareCache<[], unknown>('DELETE FROM "source_scores"').run()
}

// ============================================================================
// 4. roam_graph_cache (replaces roam-graph-cache.json)
// ============================================================================

export const cacheRoamGraphLoadAll = (now = Date.now()): RoamGraphCacheRow[] => {
  return dbPrepareCache<[number], RoamGraphCacheRow>(
    'SELECT * FROM "roam_graph_cache" WHERE "expires_at" > ?'
  ).all(now)
}

export const cacheRoamGraphGet = (cacheKey: string, now = Date.now()): RoamGraphCacheRow | null => {
  const row = dbPrepareCache<[string], RoamGraphCacheRow>(
    'SELECT * FROM "roam_graph_cache" WHERE "cache_key" = ?'
  ).get(cacheKey)
  if (!row) return null
  if (row.expires_at <= now) {
    dbPrepareCache<[string], unknown>('DELETE FROM "roam_graph_cache" WHERE "cache_key" = ?').run(cacheKey)
    return null
  }
  return row
}

export const cacheRoamGraphUpsert = (row: RoamGraphCacheRow): void => {
  dbPrepareCache<RoamGraphCacheRow, unknown>(
    `INSERT INTO "roam_graph_cache" ("cache_key", "kind", "payload_json", "expires_at", "updated_at")
     VALUES (@cache_key, @kind, @payload_json, @expires_at, @updated_at)
     ON CONFLICT("cache_key") DO UPDATE SET
       "kind" = excluded."kind",
       "payload_json" = excluded."payload_json",
       "expires_at" = excluded."expires_at",
       "updated_at" = excluded."updated_at"`
  ).run(row)
}

export const cacheRoamGraphPruneExpired = (now = Date.now()): number => {
  return dbPrepareCache<[number], unknown>('DELETE FROM "roam_graph_cache" WHERE "expires_at" <= ?').run(now).changes
}

export const cacheRoamGraphClear = (): void => {
  dbPrepareCache<[], unknown>('DELETE FROM "roam_graph_cache"').run()
}
