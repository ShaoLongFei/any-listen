import { dbPrepare } from '../../db'

export interface DownloadedTrackRow {
  track_key: string
  music_id: string
  source: string
  name: string
  singer: string
  album_name: string | null
  interval: string | null
  track_json: string
  is_single: number
  requested_quality: AnyListen.DownloadV2.DownloadQuality
  actual_quality: AnyListen.DownloadV2.DownloadQuality
  audio_file_key: string
  audio_ext: string
  audio_size_bytes: number
  cover_file_key: string | null
  cover_url: string | null
  has_lyric: number
  single_added_at: number | null
  downloaded_at: number
  updated_at: number
}

export interface DownloadCollectionRow {
  collection_id: string
  kind: AnyListen.DownloadV2.DownloadCollectionKind
  source_list_id: string
  source_platform: string | null
  name: string
  author: string | null
  description: string | null
  cover_file_key: string | null
  cover_url: string | null
  preferred_quality: AnyListen.DownloadV2.DownloadQuality
  auto_sync: number
  total_count: number
  created_at: number
  updated_at: number
  completed_count?: number
  failed_count?: number
  total_bytes?: number
}

export interface DownloadCollectionTrackRow {
  collection_id: string
  track_key: string
  position: number
  track_json: string
  status: AnyListen.DownloadV2.DownloadCollectionTrackStatus
  added_at: number
}

export interface DownloadCollectionTrackJoinedRow extends DownloadCollectionTrackRow {
  t_track_key: string | null
  t_music_id: string | null
  t_source: string | null
  t_name: string | null
  t_singer: string | null
  t_album_name: string | null
  t_interval: string | null
  t_track_json: string | null
  t_is_single: number | null
  t_requested_quality: AnyListen.DownloadV2.DownloadQuality | null
  t_actual_quality: AnyListen.DownloadV2.DownloadQuality | null
  t_audio_file_key: string | null
  t_audio_ext: string | null
  t_audio_size_bytes: number | null
  t_cover_file_key: string | null
  t_cover_url: string | null
  t_has_lyric: number | null
  t_single_added_at: number | null
  t_downloaded_at: number | null
  t_updated_at: number | null
}

export interface DownloadTaskRow {
  task_id: string
  track_key: string
  music_id: string
  source: string
  name: string
  singer: string
  track_json: string
  requested_quality: AnyListen.DownloadV2.DownloadQuality
  target_single: number
  target_collections: string
  status: AnyListen.DownloadV2.DownloadTaskStatus
  progress_bytes: number
  total_bytes: number
  error_message: string | null
  retry_count: number
  allow_cellular: number
  created_at: number
  updated_at: number
}

export const createSelectTrackByKeyStatement = () =>
  dbPrepare<[string], DownloadedTrackRow>(`
    SELECT * FROM "main"."downloaded_tracks"
    WHERE "track_key" = ?
  `)

export const createSelectSinglesStatement = () =>
  dbPrepare<[], DownloadedTrackRow>(`
    SELECT * FROM "main"."downloaded_tracks"
    WHERE "is_single" = 1
    ORDER BY "single_added_at" DESC, "downloaded_at" DESC
  `)

export const createSelectDownloadedQualitiesStatement = () =>
  dbPrepare<[], { track_key: string; actual_quality: AnyListen.DownloadV2.DownloadQuality }>(`
    SELECT "track_key", "actual_quality" FROM "main"."downloaded_tracks"
  `)

export const createTotalTrackCountStatement = () =>
  dbPrepare<[], { count: number }>(`
    SELECT COUNT(*) AS "count" FROM "main"."downloaded_tracks"
  `)

export const createTotalBytesStatement = () =>
  dbPrepare<[], { total: number }>(`
    SELECT COALESCE(SUM("audio_size_bytes"), 0) AS "total" FROM "main"."downloaded_tracks"
  `)

export const createUpsertTrackStatement = () =>
  dbPrepare<DownloadedTrackRow>(`
    INSERT INTO "main"."downloaded_tracks" (
      "track_key", "music_id", "source", "name", "singer", "album_name", "interval",
      "track_json", "is_single", "requested_quality", "actual_quality",
      "audio_file_key", "audio_ext", "audio_size_bytes", "cover_file_key", "cover_url",
      "has_lyric", "single_added_at", "downloaded_at", "updated_at"
    ) VALUES (
      @track_key, @music_id, @source, @name, @singer, @album_name, @interval,
      @track_json, @is_single, @requested_quality, @actual_quality,
      @audio_file_key, @audio_ext, @audio_size_bytes, @cover_file_key, @cover_url,
      @has_lyric, @single_added_at, @downloaded_at, @updated_at
    )
    ON CONFLICT("track_key") DO UPDATE SET
      "music_id" = excluded."music_id",
      "source" = excluded."source",
      "name" = excluded."name",
      "singer" = excluded."singer",
      "album_name" = excluded."album_name",
      "interval" = excluded."interval",
      "track_json" = excluded."track_json",
      "is_single" = excluded."is_single",
      "requested_quality" = excluded."requested_quality",
      "actual_quality" = excluded."actual_quality",
      "audio_file_key" = excluded."audio_file_key",
      "audio_ext" = excluded."audio_ext",
      "audio_size_bytes" = excluded."audio_size_bytes",
      "cover_file_key" = excluded."cover_file_key",
      "cover_url" = excluded."cover_url",
      "has_lyric" = excluded."has_lyric",
      "single_added_at" = excluded."single_added_at",
      "downloaded_at" = excluded."downloaded_at",
      "updated_at" = excluded."updated_at"
  `)

export const createMarkSingleStatement = () =>
  dbPrepare<{ track_key: string; now: number }>(`
    UPDATE "main"."downloaded_tracks"
    SET "is_single" = 1,
        "single_added_at" = COALESCE("single_added_at", @now),
        "updated_at" = @now
    WHERE "track_key" = @track_key
  `)

export const createClearSingleFlagStatement = () =>
  dbPrepare<{ track_key: string; now: number }>(`
    UPDATE "main"."downloaded_tracks"
    SET "is_single" = 0,
        "single_added_at" = NULL,
        "updated_at" = @now
    WHERE "track_key" = @track_key
  `)

export const createDeleteTrackStatement = () =>
  dbPrepare<[string]>(`
    DELETE FROM "main"."downloaded_tracks"
    WHERE "track_key" = ?
  `)

export const createCountCollectionRefsForTrackStatement = () =>
  dbPrepare<[string], { count: number }>(`
    SELECT COUNT(*) AS "count" FROM "main"."download_collection_tracks"
    WHERE "track_key" = ?
  `)

export const createCountAudioFileRefsStatement = () =>
  dbPrepare<[string], { count: number }>(`
    SELECT COUNT(*) AS "count" FROM "main"."downloaded_tracks"
    WHERE "audio_file_key" = ?
  `)

export const createCountCoverFileRefsInTracksStatement = () =>
  dbPrepare<[string], { count: number }>(`
    SELECT COUNT(*) AS "count" FROM "main"."downloaded_tracks"
    WHERE "cover_file_key" = ?
  `)

export const createCountCoverFileRefsInCollectionsStatement = () =>
  dbPrepare<[string], { count: number }>(`
    SELECT COUNT(*) AS "count" FROM "main"."download_collections"
    WHERE "cover_file_key" = ?
  `)

export const createDeleteDownloadedLyricByMusicIdStatement = () =>
  dbPrepare<[string]>(`
    DELETE FROM "main"."lyric"
    WHERE "id" = ? AND "type" = 'downloaded'
  `)

const COLLECTION_SUMMARY_SELECT = `
  SELECT
    c.*,
    COALESCE(SUM(CASE WHEN ct."status" = 'completed' THEN 1 ELSE 0 END), 0) AS "completed_count",
    COALESCE(SUM(CASE WHEN ct."status" = 'failed' THEN 1 ELSE 0 END), 0) AS "failed_count",
    COALESCE(SUM(dt."audio_size_bytes"), 0) AS "total_bytes"
  FROM "main"."download_collections" c
  LEFT JOIN "main"."download_collection_tracks" ct ON ct."collection_id" = c."collection_id"
  LEFT JOIN "main"."downloaded_tracks" dt ON dt."track_key" = ct."track_key"
`

export const createSelectCollectionsStatement = () =>
  dbPrepare<[], DownloadCollectionRow>(`
    ${COLLECTION_SUMMARY_SELECT}
    GROUP BY c."collection_id"
    ORDER BY c."updated_at" DESC
  `)

export const createSelectCollectionByIdStatement = () =>
  dbPrepare<[string], DownloadCollectionRow>(`
    ${COLLECTION_SUMMARY_SELECT}
    WHERE c."collection_id" = ?
    GROUP BY c."collection_id"
  `)

export const createSelectAutoSyncCollectionByUserListIdStatement = () =>
  dbPrepare<[string], DownloadCollectionRow>(`
    ${COLLECTION_SUMMARY_SELECT}
    WHERE c."kind" = 'user' AND c."source_list_id" = ? AND c."auto_sync" = 1
    GROUP BY c."collection_id"
    LIMIT 1
  `)

export const createUpsertCollectionStatement = () =>
  dbPrepare<Omit<DownloadCollectionRow, 'completed_count' | 'failed_count' | 'total_bytes'>>(`
    INSERT INTO "main"."download_collections" (
      "collection_id", "kind", "source_list_id", "source_platform", "name",
      "author", "description", "cover_file_key", "cover_url",
      "preferred_quality", "auto_sync", "total_count", "created_at", "updated_at"
    ) VALUES (
      @collection_id, @kind, @source_list_id, @source_platform, @name,
      @author, @description, @cover_file_key, @cover_url,
      @preferred_quality, @auto_sync, @total_count, @created_at, @updated_at
    )
    ON CONFLICT("collection_id") DO UPDATE SET
      "kind" = excluded."kind",
      "source_list_id" = excluded."source_list_id",
      "source_platform" = excluded."source_platform",
      "name" = excluded."name",
      "author" = COALESCE(excluded."author", "download_collections"."author"),
      "description" = COALESCE(excluded."description", "download_collections"."description"),
      "cover_file_key" = COALESCE(excluded."cover_file_key", "download_collections"."cover_file_key"),
      "cover_url" = COALESCE(excluded."cover_url", "download_collections"."cover_url"),
      "preferred_quality" = excluded."preferred_quality",
      "auto_sync" = excluded."auto_sync",
      "total_count" = excluded."total_count",
      "updated_at" = excluded."updated_at"
  `)

export const createDeleteCollectionStatement = () =>
  dbPrepare<[string]>(`
    DELETE FROM "main"."download_collections"
    WHERE "collection_id" = ?
  `)

export const createSyncCollectionTotalCountStatement = () =>
  dbPrepare<{ collection_id: string; now: number }>(`
    UPDATE "main"."download_collections"
    SET "total_count" = (
          SELECT COUNT(*) FROM "main"."download_collection_tracks"
          WHERE "collection_id" = @collection_id
        ),
        "updated_at" = @now
    WHERE "collection_id" = @collection_id
  `)

export const createSelectCollectionTrackKeysStatement = () =>
  dbPrepare<[string], { track_key: string }>(`
    SELECT "track_key" FROM "main"."download_collection_tracks"
    WHERE "collection_id" = ?
  `)

export const createSelectCollectionTracksStatement = () =>
  dbPrepare<[string], DownloadCollectionTrackJoinedRow>(`
    SELECT
      ct."collection_id", ct."track_key", ct."position", ct."track_json", ct."status", ct."added_at",
      dt."track_key" AS "t_track_key",
      dt."music_id" AS "t_music_id",
      dt."source" AS "t_source",
      dt."name" AS "t_name",
      dt."singer" AS "t_singer",
      dt."album_name" AS "t_album_name",
      dt."interval" AS "t_interval",
      dt."track_json" AS "t_track_json",
      dt."is_single" AS "t_is_single",
      dt."requested_quality" AS "t_requested_quality",
      dt."actual_quality" AS "t_actual_quality",
      dt."audio_file_key" AS "t_audio_file_key",
      dt."audio_ext" AS "t_audio_ext",
      dt."audio_size_bytes" AS "t_audio_size_bytes",
      dt."cover_file_key" AS "t_cover_file_key",
      dt."cover_url" AS "t_cover_url",
      dt."has_lyric" AS "t_has_lyric",
      dt."single_added_at" AS "t_single_added_at",
      dt."downloaded_at" AS "t_downloaded_at",
      dt."updated_at" AS "t_updated_at"
    FROM "main"."download_collection_tracks" ct
    LEFT JOIN "main"."downloaded_tracks" dt ON dt."track_key" = ct."track_key"
    WHERE ct."collection_id" = ?
    ORDER BY ct."position" ASC, ct."added_at" ASC
  `)

export const createUpsertCollectionTrackStatement = () =>
  dbPrepare<DownloadCollectionTrackRow>(`
    INSERT INTO "main"."download_collection_tracks" (
      "collection_id", "track_key", "position", "track_json", "status", "added_at"
    ) VALUES (
      @collection_id, @track_key, @position, @track_json, @status, @added_at
    )
    ON CONFLICT("collection_id", "track_key") DO UPDATE SET
      "position" = excluded."position",
      "track_json" = excluded."track_json",
      "status" = excluded."status"
  `)

export const createUpdateCollectionTrackStatusStatement = () =>
  dbPrepare<{ collection_id: string; track_key: string; status: AnyListen.DownloadV2.DownloadCollectionTrackStatus }>(`
    UPDATE "main"."download_collection_tracks"
    SET "status" = @status
    WHERE "collection_id" = @collection_id AND "track_key" = @track_key
  `)

export const createDeleteCollectionTracksStatement = () =>
  dbPrepare<[string]>(`
    DELETE FROM "main"."download_collection_tracks"
    WHERE "collection_id" = ?
  `)

export const createDeleteSingleCollectionTrackStatement = () =>
  dbPrepare<[string, string]>(`
    DELETE FROM "main"."download_collection_tracks"
    WHERE "collection_id" = ? AND "track_key" = ?
  `)

export const createSelectTasksStatement = () =>
  dbPrepare<[], DownloadTaskRow>(`
    SELECT * FROM "main"."download_tasks"
    ORDER BY "created_at" ASC
  `)

export const createSelectTaskByTrackKeyStatement = () =>
  dbPrepare<[string], DownloadTaskRow>(`
    SELECT * FROM "main"."download_tasks"
    WHERE "track_key" = ?
  `)

export const createSelectTasksContainingCollectionStatement = () =>
  dbPrepare<[string], DownloadTaskRow>(`
    SELECT * FROM "main"."download_tasks"
    WHERE "target_collections" LIKE ?
  `)

export const createInsertTaskStatement = () =>
  dbPrepare<DownloadTaskRow>(`
    INSERT INTO "main"."download_tasks" (
      "task_id", "track_key", "music_id", "source", "name", "singer", "track_json",
      "requested_quality", "target_single", "target_collections", "status",
      "progress_bytes", "total_bytes", "error_message", "retry_count",
      "allow_cellular", "created_at", "updated_at"
    ) VALUES (
      @task_id, @track_key, @music_id, @source, @name, @singer, @track_json,
      @requested_quality, @target_single, @target_collections, @status,
      @progress_bytes, @total_bytes, @error_message, @retry_count,
      @allow_cellular, @created_at, @updated_at
    )
  `)

export const createUpdateTaskMergeStatement = () =>
  dbPrepare<DownloadTaskRow>(`
    UPDATE "main"."download_tasks"
    SET "music_id" = @music_id,
        "source" = @source,
        "name" = @name,
        "singer" = @singer,
        "track_json" = @track_json,
        "requested_quality" = @requested_quality,
        "target_single" = @target_single,
        "target_collections" = @target_collections,
        "status" = @status,
        "progress_bytes" = @progress_bytes,
        "total_bytes" = @total_bytes,
        "error_message" = @error_message,
        "retry_count" = @retry_count,
        "allow_cellular" = @allow_cellular,
        "updated_at" = @updated_at
    WHERE "task_id" = @task_id
  `)

export const createUpdateTaskTargetsStatement = () =>
  dbPrepare<{ task_id: string; target_single: number; target_collections: string; updated_at: number }>(`
    UPDATE "main"."download_tasks"
    SET "target_single" = @target_single,
        "target_collections" = @target_collections,
        "updated_at" = @updated_at
    WHERE "task_id" = @task_id
  `)

export const createUpdateTaskProgressStatement = () =>
  dbPrepare<{ task_id: string; progress_bytes: number; total_bytes: number; updated_at: number }>(`
    UPDATE "main"."download_tasks"
    SET "progress_bytes" = @progress_bytes,
        "total_bytes" = @total_bytes,
        "updated_at" = @updated_at
    WHERE "task_id" = @task_id
  `)

export const createDeleteTaskStatement = () =>
  dbPrepare<[string]>(`
    DELETE FROM "main"."download_tasks"
    WHERE "task_id" = ?
  `)

export const createResetInterruptedTasksStatement = () =>
  dbPrepare<[number]>(`
    UPDATE "main"."download_tasks"
    SET "status" = 'queued',
        "updated_at" = ?
    WHERE "status" IN ('resolving', 'downloading')
  `)
