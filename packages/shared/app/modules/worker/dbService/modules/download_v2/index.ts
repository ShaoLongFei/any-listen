import { formatMsToInterval } from '@koda/common/trackNormalizer'

import { dbPrepare, getAccountDb, getDB, markAppDbMutated, type AccountScopedDb } from '../../db'
import { SPARSE_POSITION_STEP } from '../../sparseOrder'
import {
  ensureTrackStub,
  rowToMusicInfo,
  tryResolveCanonicalTrackId,
  upsertTrackFromMusicInfo,
  type TrackRow,
} from '../tracks'

export interface AssetPoolRefRow {
  kind: 'audio' | 'cover'
  file_key: string
  account_id: string
  track_key: string
  size_bytes: number
  created_at: number
}

interface DownloadedTrackJoinedRow extends TrackRow {
  dt_track_key: string
  dt_is_single: number
  dt_requested_quality: Koda.DownloadV2.DownloadQuality
  dt_actual_quality: Koda.DownloadV2.DownloadQuality
  dt_audio_file_key: string
  dt_audio_ext: string
  dt_audio_size_bytes: number
  dt_cover_file_key: string | null
  dt_cover_size_bytes: number
  dt_has_lyric: number
  dt_single_added_at: number | null
  dt_downloaded_at: number
  dt_updated_at: number
}

interface DownloadCollectionRow {
  collection_id: string
  kind: Koda.DownloadV2.DownloadCollectionKind
  source_list_id: string
  source_platform: string | null
  name: string
  author: string | null
  description: string | null
  cover_file_key: string | null
  cover_url: string | null
  preferred_quality: Koda.DownloadV2.DownloadQuality
  auto_sync: number
  total_count: number
  created_at: number
  updated_at: number
  completed_count?: number
  failed_count?: number
  total_bytes?: number
}

interface DownloadCollectionTrackJoinedRow extends TrackRow {
  ct_collection_id: string
  ct_track_key: string
  ct_position: number
  ct_status: Koda.DownloadV2.DownloadCollectionTrackStatus
  ct_added_at: number
  dt_track_key: string | null
  dt_is_single: number | null
  dt_requested_quality: Koda.DownloadV2.DownloadQuality | null
  dt_actual_quality: Koda.DownloadV2.DownloadQuality | null
  dt_audio_file_key: string | null
  dt_audio_ext: string | null
  dt_audio_size_bytes: number | null
  dt_cover_file_key: string | null
  dt_cover_size_bytes: number | null
  dt_has_lyric: number | null
  dt_single_added_at: number | null
  dt_downloaded_at: number | null
  dt_updated_at: number | null
}

interface DownloadTaskJoinedRow extends TrackRow {
  tk_task_id: string
  tk_track_key: string
  tk_requested_quality: Koda.DownloadV2.DownloadQuality
  tk_target_single: number
  tk_status: Koda.DownloadV2.DownloadTaskStatus
  tk_progress_bytes: number
  tk_total_bytes: number
  tk_error_message: string | null
  tk_retry_count: number
  tk_allow_cellular: number
  tk_created_at: number
  tk_updated_at: number
}

const QUALITY_RANK: Record<Koda.DownloadV2.DownloadQuality, number> = {
  '128k': 1,
  '320k': 2,
  flac: 3,
  flac24bit: 4,
}

const maxQuality = (
  a: Koda.DownloadV2.DownloadQuality,
  b: Koda.DownloadV2.DownloadQuality
): Koda.DownloadV2.DownloadQuality => (QUALITY_RANK[a] >= QUALITY_RANK[b] ? a : b)

const ensureTrackFromRecord = (
  trackKey: string,
  meta: {
    trackJson?: string | null
    source?: string | null
    name?: string | null
    singer?: string | null
    albumName?: string | null
    interval?: string | null
    coverUrl?: string | null
  },
  now: number
): string => {
  if (meta.trackJson) {
    try {
      const parsed = JSON.parse(meta.trackJson) as Partial<Koda.Music.MusicInfo> | null
      if (parsed && typeof parsed === 'object' && parsed.meta && typeof parsed.meta.source === 'string') {
        const hydrated: Koda.Music.MusicInfo = {
          id: typeof parsed.id === 'string' && parsed.id ? parsed.id : trackKey,
          name: typeof parsed.name === 'string' && parsed.name ? parsed.name : (meta.name ?? ''),
          singer: typeof parsed.singer === 'string' && parsed.singer ? parsed.singer : (meta.singer ?? ''),
          interval: parsed.interval ?? meta.interval ?? null,
          meta: {
            ...parsed.meta,
            albumName: parsed.meta.albumName ?? meta.albumName ?? '',
            picUrl: parsed.meta.picUrl ?? meta.coverUrl ?? null,
          },
        }
        return upsertTrackFromMusicInfo(hydrated, now)
      }
    } catch {
      // Fall through to stub upsert
    }
  }
  return ensureTrackStub(
    trackKey,
    {
      source: meta.source,
      name: meta.name,
      singer: meta.singer,
      albumName: meta.albumName,
      interval: meta.interval,
      coverUrl: meta.coverUrl,
    },
    now
  )
}

const toDownloadedTrackRecord = (row: DownloadedTrackJoinedRow): Koda.DownloadV2.DownloadedTrackRecord => {
  const musicInfo = rowToMusicInfo(row)
  return {
    trackKey: row.dt_track_key,
    musicId: row.dt_track_key,
    source: row.platform,
    name: row.name,
    singer: row.singer,
    albumName: row.album_name || null,
    interval: formatMsToInterval(row.duration_ms),
    trackJson: JSON.stringify(musicInfo),
    isSingle: row.dt_is_single === 1,
    requestedQuality: row.dt_requested_quality,
    actualQuality: row.dt_actual_quality,
    audioFileKey: row.dt_audio_file_key,
    audioExt: row.dt_audio_ext,
    audioSizeBytes: row.dt_audio_size_bytes,
    coverFileKey: row.dt_cover_file_key,
    coverSizeBytes: row.dt_cover_size_bytes,
    coverUrl: row.cover_url,
    hasLyric: row.dt_has_lyric === 1,
    singleAddedAt: row.dt_single_added_at,
    downloadedAt: row.dt_downloaded_at,
    updatedAt: row.dt_updated_at,
  }
}

const toCollectionRecord = (row: DownloadCollectionRow): Koda.DownloadV2.DownloadCollectionRecord => ({
  collectionId: row.collection_id,
  kind: row.kind,
  sourceListId: row.source_list_id,
  sourcePlatform: row.source_platform,
  name: row.name,
  author: row.author,
  description: row.description,
  coverFileKey: row.cover_file_key,
  coverUrl: row.cover_url,
  preferredQuality: row.preferred_quality,
  autoSync: row.auto_sync === 1,
  totalCount: row.total_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  completedCount: row.completed_count ?? 0,
  failedCount: row.failed_count ?? 0,
  totalBytes: row.total_bytes ?? 0,
})

const toCollectionTrackRecord = (
  row: DownloadCollectionTrackJoinedRow
): Koda.DownloadV2.DownloadCollectionTrackRecord => {
  const musicInfo = rowToMusicInfo(row)
  return {
    collectionId: row.ct_collection_id,
    trackKey: row.ct_track_key,
    position: row.ct_position,
    trackJson: JSON.stringify(musicInfo),
    status: row.ct_status,
    addedAt: row.ct_added_at,
    track:
      row.dt_track_key != null
        ? toDownloadedTrackRecord({
            ...row,
            dt_track_key: row.dt_track_key,
            dt_is_single: row.dt_is_single!,
            dt_requested_quality: row.dt_requested_quality!,
            dt_actual_quality: row.dt_actual_quality!,
            dt_audio_file_key: row.dt_audio_file_key!,
            dt_audio_ext: row.dt_audio_ext!,
            dt_audio_size_bytes: row.dt_audio_size_bytes!,
            dt_cover_file_key: row.dt_cover_file_key,
            dt_cover_size_bytes: row.dt_cover_size_bytes ?? 0,
            dt_has_lyric: row.dt_has_lyric!,
            dt_single_added_at: row.dt_single_added_at,
            dt_downloaded_at: row.dt_downloaded_at!,
            dt_updated_at: row.dt_updated_at!,
          })
        : null,
  }
}

const queryTaskTargetCollectionIds = (scoped: AccountScopedDb, taskId: string): string[] => {
  return scoped
    .all<{ collection_id: string }>(
      `SELECT "collection_id" FROM "download_task_targets"
       WHERE "account_id" = @account_id AND "task_id" = @task_id
       ORDER BY "collection_id" ASC`,
      { task_id: taskId }
    )
    .map((r) => r.collection_id)
}

const toTaskRecord = (scoped: AccountScopedDb, row: DownloadTaskJoinedRow): Koda.DownloadV2.DownloadTaskRecord => {
  const musicInfo = rowToMusicInfo(row)
  return {
    taskId: row.tk_task_id,
    trackKey: row.tk_track_key,
    musicId: row.tk_track_key,
    source: row.platform,
    name: row.name,
    singer: row.singer,
    trackJson: JSON.stringify(musicInfo),
    requestedQuality: row.tk_requested_quality,
    targetSingle: row.tk_target_single === 1,
    targetCollections: queryTaskTargetCollectionIds(scoped, row.tk_task_id),
    status: row.tk_status,
    progressBytes: row.tk_progress_bytes,
    totalBytes: row.tk_total_bytes,
    errorMessage: row.tk_error_message,
    retryCount: row.tk_retry_count,
    allowCellular: row.tk_allow_cellular === 1,
    createdAt: row.tk_created_at,
    updatedAt: row.tk_updated_at,
  }
}

const isAudioReferencedInAccount = (scoped: AccountScopedDb, audioFileKey: string): boolean => {
  const row = scoped.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM "downloaded_tracks"
     WHERE "account_id" = @account_id AND "audio_file_key" = @audio_file_key`,
    { audio_file_key: audioFileKey }
  )
  return (row?.count ?? 0) > 0
}

const isCoverReferencedInAccount = (scoped: AccountScopedDb, coverFileKey: string): boolean => {
  const trackRef = scoped.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM "downloaded_tracks"
     WHERE "account_id" = @account_id AND "cover_file_key" = @cover_file_key`,
    { cover_file_key: coverFileKey }
  )
  if ((trackRef?.count ?? 0) > 0) return true
  const colRef = scoped.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM "download_collections"
     WHERE "account_id" = @account_id AND "cover_file_key" = @cover_file_key`,
    { cover_file_key: coverFileKey }
  )
  return (colRef?.count ?? 0) > 0
}

const deleteTargetlessTasks = (scoped: AccountScopedDb): void => {
  scoped.run(
    `DELETE FROM "download_tasks"
     WHERE "account_id" = @account_id
       AND "target_single" = 0
       AND NOT EXISTS (
         SELECT 1 FROM "download_task_targets" dtt
         WHERE dtt."account_id" = "download_tasks"."account_id"
           AND dtt."task_id" = "download_tasks"."task_id"
       )`
  )
}

const collectOrphansForTrackKeys = (
  scoped: AccountScopedDb,
  trackKeys: string[]
): Koda.DownloadV2.DownloadOrphanAsset[] => {
  const uniqueKeys = Array.from(new Set(trackKeys))
  const orphans: Koda.DownloadV2.DownloadOrphanAsset[] = []

  for (const trackKey of uniqueKeys) {
    const row = scoped.get<{
      track_key: string
      is_single: number
      audio_file_key: string
      cover_file_key: string | null
    }>(
      `SELECT "track_key", "is_single", "audio_file_key", "cover_file_key"
       FROM "downloaded_tracks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: trackKey }
    )
    if (!row || row.is_single === 1) continue

    const colRefs = scoped.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM "download_collection_tracks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: trackKey }
    )
    if ((colRefs?.count ?? 0) > 0) continue

    scoped.run(
      `DELETE FROM "downloaded_tracks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: trackKey }
    )
    scoped.run(
      `DELETE FROM "user_lyrics"
       WHERE "account_id" = @account_id AND "track_key" = @track_key AND "kind" = 'downloaded'`,
      { track_key: trackKey }
    )

    const audioFileKey = isAudioReferencedInAccount(scoped, row.audio_file_key) ? null : row.audio_file_key
    const coverFileKey =
      row.cover_file_key && !isCoverReferencedInAccount(scoped, row.cover_file_key) ? row.cover_file_key : null

    orphans.push({
      trackKey: row.track_key,
      musicId: row.track_key,
      audioFileKey,
      coverFileKey,
    })
  }
  return orphans
}

const DOWNLOADED_TRACK_SELECT = `
  SELECT
    t.*,
    dt."track_key" AS "dt_track_key",
    dt."is_single" AS "dt_is_single",
    dt."requested_quality" AS "dt_requested_quality",
    dt."actual_quality" AS "dt_actual_quality",
    dt."audio_file_key" AS "dt_audio_file_key",
    dt."audio_ext" AS "dt_audio_ext",
    dt."audio_size_bytes" AS "dt_audio_size_bytes",
    dt."cover_file_key" AS "dt_cover_file_key",
    dt."cover_size_bytes" AS "dt_cover_size_bytes",
    dt."has_lyric" AS "dt_has_lyric",
    dt."single_added_at" AS "dt_single_added_at",
    dt."downloaded_at" AS "dt_downloaded_at",
    dt."updated_at" AS "dt_updated_at"
  FROM "downloaded_tracks" dt
  INNER JOIN "tracks" t ON t."track_key" = dt."track_key"
`

const COLLECTION_SUMMARY_SELECT = `
  SELECT
    c.*,
    COALESCE(SUM(CASE WHEN ct."status" = 'completed' THEN 1 ELSE 0 END), 0) AS "completed_count",
    COALESCE(SUM(CASE WHEN ct."status" = 'failed' THEN 1 ELSE 0 END), 0) AS "failed_count",
    COALESCE(SUM(dt."audio_size_bytes" + dt."cover_size_bytes"), 0) AS "total_bytes"
  FROM "download_collections" c
  LEFT JOIN "download_collection_tracks" ct
    ON ct."account_id" = c."account_id" AND ct."collection_id" = c."collection_id"
  LEFT JOIN "downloaded_tracks" dt
    ON dt."account_id" = ct."account_id" AND dt."track_key" = ct."track_key"
`

const TASK_SELECT = `
  SELECT
    t.*,
    tk."task_id" AS "tk_task_id",
    tk."track_key" AS "tk_track_key",
    tk."requested_quality" AS "tk_requested_quality",
    tk."target_single" AS "tk_target_single",
    tk."status" AS "tk_status",
    tk."progress_bytes" AS "tk_progress_bytes",
    tk."total_bytes" AS "tk_total_bytes",
    tk."error_message" AS "tk_error_message",
    tk."retry_count" AS "tk_retry_count",
    tk."allow_cellular" AS "tk_allow_cellular",
    tk."created_at" AS "tk_created_at",
    tk."updated_at" AS "tk_updated_at"
  FROM "download_tasks" tk
  INNER JOIN "tracks" t ON t."track_key" = tk."track_key"
`

export const dlGetOverview = (): Koda.DownloadV2.DownloadOverview => {
  const scoped = getAccountDb()
  const singles = scoped
    .all<DownloadedTrackJoinedRow>(
      `${DOWNLOADED_TRACK_SELECT}
       WHERE dt."account_id" = @account_id AND dt."is_single" = 1
       ORDER BY dt."single_added_at" DESC, dt."downloaded_at" DESC`
    )
    .map(toDownloadedTrackRecord)

  const collections = scoped
    .all<DownloadCollectionRow>(
      `${COLLECTION_SUMMARY_SELECT}
       WHERE c."account_id" = @account_id
       GROUP BY c."account_id", c."collection_id"
       ORDER BY c."updated_at" DESC`
    )
    .map(toCollectionRecord)

  const tasks = scoped
    .all<DownloadTaskJoinedRow>(
      `${TASK_SELECT}
       WHERE tk."account_id" = @account_id
       ORDER BY tk."created_at" ASC`
    )
    .map((row) => toTaskRecord(scoped, row))

  const totalRow = scoped.get<{ total: number }>(
    `SELECT COALESCE(SUM("audio_size_bytes" + "cover_size_bytes"), 0) AS total
     FROM "downloaded_tracks"
     WHERE "account_id" = @account_id`
  )

  const qualityRows = scoped.all<{ track_key: string; actual_quality: Koda.DownloadV2.DownloadQuality }>(
    `SELECT "track_key", "actual_quality" FROM "downloaded_tracks"
     WHERE "account_id" = @account_id`
  )
  const downloadedQualities: Record<string, Koda.DownloadV2.DownloadQuality> = {}
  for (const row of qualityRows) {
    downloadedQualities[row.track_key] = row.actual_quality
  }

  return {
    singles,
    collections,
    tasks,
    totalBytes: totalRow?.total ?? 0,
    downloadedQualities,
  }
}

export const dlTotalTrackCount = (): number => {
  const row = getAccountDb().get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM "downloaded_tracks" WHERE "account_id" = @account_id`
  )
  return row?.count ?? 0
}

export const dlGetTrack = (trackKey: string): Koda.DownloadV2.DownloadedTrackRecord | null => {
  const canonical = tryResolveCanonicalTrackId(trackKey) ?? trackKey
  const row = getAccountDb().get<DownloadedTrackJoinedRow>(
    `${DOWNLOADED_TRACK_SELECT}
     WHERE dt."account_id" = @account_id AND dt."track_key" = @track_key`,
    { track_key: canonical }
  )
  return row ? toDownloadedTrackRecord(row) : null
}

export const dlUpsertTrack = (
  record: Koda.DownloadV2.DownloadedTrackRecord
): Koda.DownloadV2.DownloadReplacedAssets => {
  const scoped = getAccountDb()
  const now = record.updatedAt || Date.now()
  return scoped.transaction(() => {
    const trackKey = ensureTrackFromRecord(
      record.trackKey,
      {
        trackJson: record.trackJson,
        source: record.source,
        name: record.name,
        singer: record.singer,
        albumName: record.albumName,
        interval: record.interval,
        coverUrl: record.coverUrl,
      },
      now
    )

    const existing = scoped.get<{
      is_single: number
      audio_file_key: string
      cover_file_key: string | null
      cover_size_bytes: number
      has_lyric: number
      single_added_at: number | null
    }>(
      `SELECT "is_single", "audio_file_key", "cover_file_key", "cover_size_bytes", "has_lyric", "single_added_at"
       FROM "downloaded_tracks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: trackKey }
    )

    const isSingle = Boolean(existing?.is_single) || record.isSingle
    const singleAddedAt = record.isSingle
      ? (record.singleAddedAt ?? existing?.single_added_at ?? now)
      : (existing?.single_added_at ?? null)
    const coverFileKey = record.coverFileKey ?? existing?.cover_file_key ?? null
    const coverSizeBytes = record.coverSizeBytes ?? existing?.cover_size_bytes ?? 0
    const hasLyric = Boolean(existing?.has_lyric) || record.hasLyric

    scoped.run(
      `INSERT INTO "downloaded_tracks" (
         "account_id", "track_key", "is_single", "requested_quality", "actual_quality",
         "audio_file_key", "audio_ext", "audio_size_bytes", "cover_file_key", "cover_size_bytes",
         "has_lyric", "single_added_at", "downloaded_at", "updated_at"
       ) VALUES (
         @account_id, @track_key, @is_single, @requested_quality, @actual_quality,
         @audio_file_key, @audio_ext, @audio_size_bytes, @cover_file_key, @cover_size_bytes,
         @has_lyric, @single_added_at, @downloaded_at, @updated_at
       )
       ON CONFLICT("account_id", "track_key") DO UPDATE SET
         "is_single" = excluded."is_single",
         "requested_quality" = excluded."requested_quality",
         "actual_quality" = excluded."actual_quality",
         "audio_file_key" = excluded."audio_file_key",
         "audio_ext" = excluded."audio_ext",
         "audio_size_bytes" = excluded."audio_size_bytes",
         "cover_file_key" = excluded."cover_file_key",
         "cover_size_bytes" = excluded."cover_size_bytes",
         "has_lyric" = excluded."has_lyric",
         "single_added_at" = excluded."single_added_at",
         "downloaded_at" = excluded."downloaded_at",
         "updated_at" = excluded."updated_at"`,
      {
        track_key: trackKey,
        is_single: isSingle ? 1 : 0,
        requested_quality: record.requestedQuality,
        actual_quality: record.actualQuality,
        audio_file_key: record.audioFileKey,
        audio_ext: record.audioExt,
        audio_size_bytes: record.audioSizeBytes,
        cover_file_key: coverFileKey,
        cover_size_bytes: coverSizeBytes,
        has_lyric: hasLyric ? 1 : 0,
        single_added_at: singleAddedAt,
        downloaded_at: record.downloadedAt,
        updated_at: now,
      }
    )

    let replacedAudioFileKey: string | null = null
    if (
      existing &&
      existing.audio_file_key !== record.audioFileKey &&
      !isAudioReferencedInAccount(scoped, existing.audio_file_key)
    ) {
      replacedAudioFileKey = existing.audio_file_key
    }
    let replacedCoverFileKey: string | null = null
    if (
      existing?.cover_file_key &&
      existing.cover_file_key !== coverFileKey &&
      !isCoverReferencedInAccount(scoped, existing.cover_file_key)
    ) {
      replacedCoverFileKey = existing.cover_file_key
    }

    return {
      audioFileKey: replacedAudioFileKey,
      coverFileKey: replacedCoverFileKey,
    }
  })
}

export const dlMarkSingle = (
  trackKey: string,
  now = Date.now()
): Koda.DownloadV2.DownloadedTrackRecord | null => {
  const canonical = tryResolveCanonicalTrackId(trackKey) ?? trackKey
  getAccountDb().run(
    `UPDATE "downloaded_tracks"
     SET "is_single" = 1,
         "single_added_at" = COALESCE("single_added_at", @now),
         "updated_at" = @now
     WHERE "account_id" = @account_id AND "track_key" = @track_key`,
    { track_key: canonical, now }
  )
  return dlGetTrack(canonical)
}

export const dlRemoveSingleAndCollectOrphans = (
  trackKeys: string[]
): Koda.DownloadV2.DownloadOrphanAsset[] => {
  if (!trackKeys.length) return []
  const scoped = getAccountDb()
  const now = Date.now()
  return scoped.transaction(() => {
    const canonicalKeys = trackKeys.map((k) => tryResolveCanonicalTrackId(k) ?? k)
    for (const trackKey of canonicalKeys) {
      scoped.run(
        `UPDATE "downloaded_tracks"
         SET "is_single" = 0, "single_added_at" = NULL, "updated_at" = @now
         WHERE "account_id" = @account_id AND "track_key" = @track_key`,
        { track_key: trackKey, now }
      )
      scoped.run(
        `UPDATE "download_tasks"
         SET "target_single" = 0, "updated_at" = @now
         WHERE "account_id" = @account_id AND "track_key" = @track_key AND "target_single" = 1`,
        { track_key: trackKey, now }
      )
    }
    deleteTargetlessTasks(scoped)
    return collectOrphansForTrackKeys(scoped, canonicalKeys)
  })
}

export const dlUpsertCollection = (
  col: Koda.DownloadV2.DownloadCollectionRecord,
  tracks: Koda.DownloadV2.DownloadCollectionTrackRecord[]
): void => {
  const scoped = getAccountDb()
  const now = col.updatedAt || Date.now()
  scoped.transaction(() => {
    scoped.run(
      `INSERT INTO "download_collections" (
         "account_id", "collection_id", "kind", "source_list_id", "source_platform", "name",
         "author", "description", "cover_file_key", "cover_url",
         "preferred_quality", "auto_sync", "total_count", "created_at", "updated_at"
       ) VALUES (
         @account_id, @collection_id, @kind, @source_list_id, @source_platform, @name,
         @author, @description, @cover_file_key, @cover_url,
         @preferred_quality, @auto_sync, @total_count, @created_at, @updated_at
       )
       ON CONFLICT("account_id", "collection_id") DO UPDATE SET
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
         "updated_at" = excluded."updated_at"`,
      {
        collection_id: col.collectionId,
        kind: col.kind,
        source_list_id: col.sourceListId,
        source_platform: col.sourcePlatform ?? null,
        name: col.name,
        author: col.author ?? null,
        description: col.description ?? null,
        cover_file_key: col.coverFileKey ?? null,
        cover_url: col.coverUrl ?? null,
        preferred_quality: col.preferredQuality,
        auto_sync: col.autoSync ? 1 : 0,
        total_count: col.totalCount,
        created_at: col.createdAt,
        updated_at: now,
      }
    )

    for (let i = 0; i < tracks.length; i++) {
      const item = tracks[i]
      const trackKey = ensureTrackFromRecord(item.trackKey, { trackJson: item.trackJson }, now)
      const position = Number.isFinite(item.position) ? item.position : (i + 1) * SPARSE_POSITION_STEP
      scoped.run(
        `INSERT INTO "download_collection_tracks" (
           "account_id", "collection_id", "track_key", "position", "status", "added_at"
         ) VALUES (
           @account_id, @collection_id, @track_key, @position, @status, @added_at
         )
         ON CONFLICT("account_id", "collection_id", "track_key") DO UPDATE SET
           "position" = excluded."position",
           "status" = excluded."status"`,
        {
          collection_id: item.collectionId,
          track_key: trackKey,
          position,
          status: item.status,
          added_at: item.addedAt,
        }
      )
    }
  })
}

export const dlGetCollection = (collectionId: string): Koda.DownloadV2.DownloadCollectionRecord | null => {
  const row = getAccountDb().get<DownloadCollectionRow>(
    `${COLLECTION_SUMMARY_SELECT}
     WHERE c."account_id" = @account_id AND c."collection_id" = @collection_id
     GROUP BY c."account_id", c."collection_id"`,
    { collection_id: collectionId }
  )
  return row ? toCollectionRecord(row) : null
}

export const dlUpdateCollectionMeta = (
  collectionId: string,
  patch: {
    name?: string
    preferredQuality?: Koda.DownloadV2.DownloadQuality
    autoSync?: boolean
    totalCount?: number
    coverFileKey?: string | null
    coverUrl?: string | null
  }
): Koda.DownloadV2.DownloadCollectionRecord | null => {
  const sets: string[] = ['"updated_at" = @updated_at']
  const params: Record<string, unknown> = {
    collection_id: collectionId,
    updated_at: Date.now(),
  }
  if (patch.name !== undefined) {
    sets.push('"name" = @name')
    params.name = patch.name
  }
  if (patch.preferredQuality !== undefined) {
    sets.push('"preferred_quality" = @preferred_quality')
    params.preferred_quality = patch.preferredQuality
  }
  if (patch.autoSync !== undefined) {
    sets.push('"auto_sync" = @auto_sync')
    params.auto_sync = patch.autoSync ? 1 : 0
  }
  if (patch.totalCount !== undefined) {
    sets.push('"total_count" = @total_count')
    params.total_count = patch.totalCount
  }
  if ('coverFileKey' in patch && patch.coverFileKey !== undefined) {
    sets.push('"cover_file_key" = @cover_file_key')
    params.cover_file_key = patch.coverFileKey
  }
  if ('coverUrl' in patch && patch.coverUrl !== undefined) {
    sets.push('"cover_url" = @cover_url')
    params.cover_url = patch.coverUrl
  }
  getAccountDb().run(
    `UPDATE "download_collections"
     SET ${sets.join(', ')}
     WHERE "account_id" = @account_id AND "collection_id" = @collection_id`,
    params
  )
  return dlGetCollection(collectionId)
}

export const dlGetCollectionTracks = (
  collectionId: string
): Koda.DownloadV2.DownloadCollectionTrackRecord[] => {
  const rows = getAccountDb().all<DownloadCollectionTrackJoinedRow>(
    `SELECT
       t.*,
       ct."collection_id" AS "ct_collection_id",
       ct."track_key" AS "ct_track_key",
       ct."position" AS "ct_position",
       ct."status" AS "ct_status",
       ct."added_at" AS "ct_added_at",
       dt."track_key" AS "dt_track_key",
       dt."is_single" AS "dt_is_single",
       dt."requested_quality" AS "dt_requested_quality",
       dt."actual_quality" AS "dt_actual_quality",
       dt."audio_file_key" AS "dt_audio_file_key",
       dt."audio_ext" AS "dt_audio_ext",
       dt."audio_size_bytes" AS "dt_audio_size_bytes",
       dt."cover_file_key" AS "dt_cover_file_key",
       dt."cover_size_bytes" AS "dt_cover_size_bytes",
       dt."has_lyric" AS "dt_has_lyric",
       dt."single_added_at" AS "dt_single_added_at",
       dt."downloaded_at" AS "dt_downloaded_at",
       dt."updated_at" AS "dt_updated_at"
     FROM "download_collection_tracks" ct
     INNER JOIN "tracks" t ON t."track_key" = ct."track_key"
     LEFT JOIN "downloaded_tracks" dt
       ON dt."account_id" = ct."account_id" AND dt."track_key" = ct."track_key"
     WHERE ct."account_id" = @account_id AND ct."collection_id" = @collection_id
     ORDER BY ct."position" ASC, ct."added_at" ASC`,
    { collection_id: collectionId }
  )
  return rows.map(toCollectionTrackRecord)
}

export const dlUpdateCollectionTrackStatus = (
  collectionId: string,
  trackKey: string,
  status: Koda.DownloadV2.DownloadCollectionTrackStatus
): void => {
  const canonical = tryResolveCanonicalTrackId(trackKey) ?? trackKey
  getAccountDb().run(
    `UPDATE "download_collection_tracks"
     SET "status" = @status
     WHERE "account_id" = @account_id AND "collection_id" = @collection_id AND "track_key" = @track_key`,
    { collection_id: collectionId, track_key: canonical, status }
  )
}

export const dlFindAutoSyncCollectionByUserListId = (
  userListId: string
): Koda.DownloadV2.DownloadCollectionRecord | null => {
  const row = getAccountDb().get<DownloadCollectionRow>(
    `${COLLECTION_SUMMARY_SELECT}
     WHERE c."account_id" = @account_id AND c."kind" = 'user' AND c."source_list_id" = @source_list_id AND c."auto_sync" = 1
     GROUP BY c."account_id", c."collection_id"
     LIMIT 1`,
    { source_list_id: userListId }
  )
  return row ? toCollectionRecord(row) : null
}

export const dlRemoveCollectionAndCollectOrphans = (
  collectionId: string
): Koda.DownloadV2.DownloadOrphanAsset[] => {
  const scoped = getAccountDb()
  return scoped.transaction(() => {
    const trackKeys = scoped
      .all<{ track_key: string }>(
        `SELECT "track_key" FROM "download_collection_tracks"
         WHERE "account_id" = @account_id AND "collection_id" = @collection_id`,
        { collection_id: collectionId }
      )
      .map((r) => r.track_key)

    // ON DELETE CASCADE cleans download_collection_tracks AND download_task_targets automatically!
    scoped.run(
      `DELETE FROM "download_collections"
       WHERE "account_id" = @account_id AND "collection_id" = @collection_id`,
      { collection_id: collectionId }
    )

    deleteTargetlessTasks(scoped)
    return collectOrphansForTrackKeys(scoped, trackKeys)
  })
}

export const dlDetachTrackFromCollectionAndCollectOrphans = (
  collectionId: string,
  trackKey: string
): Koda.DownloadV2.DownloadOrphanAsset[] => {
  const scoped = getAccountDb()
  const canonical = tryResolveCanonicalTrackId(trackKey) ?? trackKey
  const now = Date.now()
  return scoped.transaction(() => {
    scoped.run(
      `DELETE FROM "download_collection_tracks"
       WHERE "account_id" = @account_id AND "collection_id" = @collection_id AND "track_key" = @track_key`,
      { collection_id: collectionId, track_key: canonical }
    )
    scoped.run(
      `UPDATE "download_collections"
       SET "total_count" = (
             SELECT COUNT(*) FROM "download_collection_tracks"
             WHERE "account_id" = @account_id AND "collection_id" = @collection_id
           ),
           "updated_at" = @now
       WHERE "account_id" = @account_id AND "collection_id" = @collection_id`,
      { collection_id: collectionId, now }
    )

    const task = scoped.get<{ task_id: string }>(
      `SELECT "task_id" FROM "download_tasks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: canonical }
    )
    if (task) {
      scoped.run(
        `DELETE FROM "download_task_targets"
         WHERE "account_id" = @account_id AND "task_id" = @task_id AND "collection_id" = @collection_id`,
        { task_id: task.task_id, collection_id: collectionId }
      )
      deleteTargetlessTasks(scoped)
    }
    return collectOrphansForTrackKeys(scoped, [canonical])
  })
}

export const dlUpsertTask = (task: Koda.DownloadV2.DownloadTaskRecord): Koda.DownloadV2.DownloadTaskRecord => {
  const scoped = getAccountDb()
  const now = task.updatedAt || Date.now()
  return scoped.transaction(() => {
    const trackKey = ensureTrackFromRecord(
      task.trackKey,
      {
        trackJson: task.trackJson,
        source: task.source,
        name: task.name,
        singer: task.singer,
      },
      now
    )

    const existing = scoped.get<{
      task_id: string
      requested_quality: Koda.DownloadV2.DownloadQuality
      target_single: number
      status: Koda.DownloadV2.DownloadTaskStatus
      progress_bytes: number
      total_bytes: number
      error_message: string | null
      retry_count: number
      allow_cellular: number
      created_at: number
    }>(
      `SELECT "task_id", "requested_quality", "target_single", "status", "progress_bytes",
              "total_bytes", "error_message", "retry_count", "allow_cellular", "created_at"
       FROM "download_tasks"
       WHERE "account_id" = @account_id AND "track_key" = @track_key`,
      { track_key: trackKey }
    )

    let activeTaskId: string
    if (!existing) {
      activeTaskId = task.taskId
      scoped.run(
        `INSERT INTO "download_tasks" (
           "account_id", "task_id", "track_key", "requested_quality", "target_single",
           "status", "progress_bytes", "total_bytes", "error_message", "retry_count",
           "allow_cellular", "created_at", "updated_at"
         ) VALUES (
           @account_id, @task_id, @track_key, @requested_quality, @target_single,
           @status, @progress_bytes, @total_bytes, @error_message, @retry_count,
           @allow_cellular, @created_at, @updated_at
         )`,
        {
          task_id: activeTaskId,
          track_key: trackKey,
          requested_quality: task.requestedQuality,
          target_single: task.targetSingle ? 1 : 0,
          status: task.status,
          progress_bytes: task.progressBytes,
          total_bytes: task.totalBytes,
          error_message: task.errorMessage ?? null,
          retry_count: task.retryCount,
          allow_cellular: task.allowCellular ? 1 : 0,
          created_at: task.createdAt,
          updated_at: now,
        }
      )
    } else {
      activeTaskId = existing.task_id
      const isActive = existing.status === 'resolving' || existing.status === 'downloading'
      const nextStatus: Koda.DownloadV2.DownloadTaskStatus = isActive
        ? existing.status
        : task.status === 'queued'
          ? 'queued'
          : existing.status

      scoped.run(
        `UPDATE "download_tasks"
         SET "requested_quality" = @requested_quality,
             "target_single" = @target_single,
             "status" = @status,
             "progress_bytes" = @progress_bytes,
             "total_bytes" = @total_bytes,
             "error_message" = @error_message,
             "retry_count" = @retry_count,
             "allow_cellular" = @allow_cellular,
             "updated_at" = @updated_at
         WHERE "account_id" = @account_id AND "task_id" = @task_id`,
        {
          task_id: activeTaskId,
          requested_quality: maxQuality(existing.requested_quality, task.requestedQuality),
          target_single: existing.target_single === 1 || task.targetSingle ? 1 : 0,
          status: nextStatus,
          progress_bytes: isActive ? existing.progress_bytes : task.progressBytes,
          total_bytes: isActive ? existing.total_bytes : Math.max(existing.total_bytes, task.totalBytes),
          error_message: nextStatus === 'queued' ? null : existing.error_message,
          retry_count: nextStatus === 'queued' && existing.status === 'failed' ? 0 : existing.retry_count,
          allow_cellular: existing.allow_cellular === 1 || task.allowCellular ? 1 : 0,
          updated_at: now,
        }
      )
    }

    for (const collectionId of task.targetCollections) {
      scoped.run(
        `INSERT OR IGNORE INTO "download_task_targets" ("account_id", "task_id", "collection_id")
         VALUES (@account_id, @task_id, @collection_id)`,
        { task_id: activeTaskId, collection_id: collectionId }
      )
    }

    const row = scoped.get<DownloadTaskJoinedRow>(
      `${TASK_SELECT}
       WHERE tk."account_id" = @account_id AND tk."task_id" = @task_id`,
      { task_id: activeTaskId }
    )!
    return toTaskRecord(scoped, row)
  })
}

export const dlUpdateTaskProgress = (taskId: string, progressBytes: number, totalBytes: number): void => {
  getAccountDb().run(
    `UPDATE "download_tasks"
     SET "progress_bytes" = @progress_bytes, "total_bytes" = @total_bytes, "updated_at" = @updated_at
     WHERE "account_id" = @account_id AND "task_id" = @task_id`,
    { task_id: taskId, progress_bytes: progressBytes, total_bytes: totalBytes, updated_at: Date.now() }
  )
}

export const dlUpdateTaskStatus = (
  taskId: string,
  patch: {
    status: Koda.DownloadV2.DownloadTaskStatus
    errorMessage?: string | null
    retryCount?: number
    allowCellular?: boolean
    progressBytes?: number
    totalBytes?: number
  }
): void => {
  const sets: string[] = ['"status" = @status', '"updated_at" = @updated_at']
  const params: Record<string, unknown> = {
    task_id: taskId,
    status: patch.status,
    updated_at: Date.now(),
  }
  if ('errorMessage' in patch && patch.errorMessage !== undefined) {
    sets.push('"error_message" = @error_message')
    params.error_message = patch.errorMessage
  }
  if (patch.retryCount !== undefined) {
    sets.push('"retry_count" = @retry_count')
    params.retry_count = patch.retryCount
  }
  if (patch.allowCellular !== undefined) {
    sets.push('"allow_cellular" = @allow_cellular')
    params.allow_cellular = patch.allowCellular ? 1 : 0
  }
  if (patch.progressBytes !== undefined) {
    sets.push('"progress_bytes" = @progress_bytes')
    params.progress_bytes = patch.progressBytes
  }
  if (patch.totalBytes !== undefined) {
    sets.push('"total_bytes" = @total_bytes')
    params.total_bytes = patch.totalBytes
  }
  getAccountDb().run(
    `UPDATE "download_tasks"
     SET ${sets.join(', ')}
     WHERE "account_id" = @account_id AND "task_id" = @task_id`,
    params
  )
}

export const dlDeleteTask = (taskId: string): void => {
  getAccountDb().run(
    `DELETE FROM "download_tasks" WHERE "account_id" = @account_id AND "task_id" = @task_id`,
    { task_id: taskId }
  )
}

export const dlListTasks = (): Koda.DownloadV2.DownloadTaskRecord[] => {
  const scoped = getAccountDb()
  const rows = scoped.all<DownloadTaskJoinedRow>(
    `${TASK_SELECT}
     WHERE tk."account_id" = @account_id
     ORDER BY tk."created_at" ASC`
  )
  return rows.map((row) => toTaskRecord(scoped, row))
}

export const dlResetInterruptedTasks = (): number => {
  return getAccountDb().run(
    `UPDATE "download_tasks"
     SET "status" = 'queued', "updated_at" = @now
     WHERE "account_id" = @account_id AND "status" IN ('resolving', 'downloading')`,
    { now: Date.now() }
  ).changes
}

// ============================================================================
// Transactional Global Asset Pool Refs (replaces global-ref-index.json & active-accounts.json)
// ============================================================================

export const dlPoolRetain = (
  kind: 'audio' | 'cover',
  fileKey: string,
  accountScope: string,
  trackKey = '',
  sizeBytes = 0
): void => {
  const res = dbPrepare<
    {
      kind: 'audio' | 'cover'
      file_key: string
      account_id: string
      track_key: string
      size_bytes: number
      created_at: number
    },
    unknown
  >(
    `INSERT INTO "asset_pool_refs" ("kind", "file_key", "account_id", "track_key", "size_bytes", "created_at")
     VALUES (@kind, @file_key, @account_id, @track_key, @size_bytes, @created_at)
     ON CONFLICT("kind", "file_key", "account_id", "track_key") DO UPDATE SET
       "size_bytes" = CASE WHEN excluded."size_bytes" > 0 THEN excluded."size_bytes" ELSE "asset_pool_refs"."size_bytes" END`
  ).run({
    kind,
    file_key: fileKey,
    account_id: accountScope,
    track_key: trackKey,
    size_bytes: sizeBytes,
    created_at: Date.now(),
  })
  if (res.changes > 0) markAppDbMutated()
}

/**
 * Releases an account's reference to a pooled asset inside a transaction.
 * Returns `{ hadRef, remainingCount }` so the caller knows atomically whether the physical file can be unlinked.
 */
export const dlPoolRelease = (
  kind: 'audio' | 'cover',
  fileKey: string,
  accountScope: string
): { hadRef: boolean; remainingCount: number } => {
  const db = getDB()
  return db.transaction(() => {
    const del = dbPrepare<[string, string, string], unknown>(
      `DELETE FROM "asset_pool_refs"
       WHERE "kind" = ? AND "file_key" = ? AND "account_id" = ?`
    ).run(kind, fileKey, accountScope)
    if (del.changes > 0) markAppDbMutated()
    const rem = dbPrepare<[string, string], { count: number }>(
      `SELECT COUNT(*) AS count FROM "asset_pool_refs"
       WHERE "kind" = ? AND "file_key" = ?`
    ).get(kind, fileKey)
    return {
      hadRef: del.changes > 0,
      remainingCount: rem?.count ?? 0,
    }
  })()
}

export const dlPoolListFileKeysByPrefix = (kind: 'audio' | 'cover', prefix: string): string[] => {
  const rows = dbPrepare<[string, string], { file_key: string }>(
    `SELECT DISTINCT "file_key" FROM "asset_pool_refs"
     WHERE "kind" = ? AND "file_key" LIKE ?`
  ).all(kind, `${prefix}%`)
  return rows.map((r) => r.file_key)
}

export const dlPoolListAllRefs = (): { audio: Record<string, string[]>; covers: Record<string, string[]> } => {
  const rows = dbPrepare<[], { kind: 'audio' | 'cover'; file_key: string; account_id: string }>(
    `SELECT DISTINCT "kind", "file_key", "account_id" FROM "asset_pool_refs"
     ORDER BY "file_key" ASC, "account_id" ASC`
  ).all()
  const audio: Record<string, string[]> = {}
  const covers: Record<string, string[]> = {}
  for (const row of rows) {
    const bucket = row.kind === 'audio' ? audio : covers
    let list = bucket[row.file_key]
    if (!list) {
      list = []
      bucket[row.file_key] = list
    }
    list.push(row.account_id)
  }
  return { audio, covers }
}

export const dlPoolGetActiveAccounts = (): string[] => {
  const rows = dbPrepare<[], { account_id: string }>(
    `SELECT DISTINCT "account_id" FROM "download_tasks" ORDER BY "account_id" ASC`
  ).all()
  return rows.map((r) => r.account_id)
}
