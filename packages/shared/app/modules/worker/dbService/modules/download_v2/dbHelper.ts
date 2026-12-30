import { getDB } from '../../db'
import type {
  DownloadCollectionRow,
  DownloadCollectionTrackJoinedRow,
  DownloadCollectionTrackRow,
  DownloadedTrackRow,
  DownloadTaskRow,
} from './statements'
import {
  createClearSingleFlagStatement,
  createCountAudioFileRefsStatement,
  createCountCollectionRefsForTrackStatement,
  createCountCoverFileRefsInCollectionsStatement,
  createCountCoverFileRefsInTracksStatement,
  createDeleteCollectionStatement,
  createDeleteCollectionTracksStatement,
  createDeleteDownloadedLyricByMusicIdStatement,
  createDeleteSingleCollectionTrackStatement,
  createDeleteTaskStatement,
  createDeleteTrackStatement,
  createInsertTaskStatement,
  createMarkSingleStatement,
  createResetInterruptedTasksStatement,
  createSelectAutoSyncCollectionByUserListIdStatement,
  createSelectCollectionByIdStatement,
  createSelectCollectionsStatement,
  createSelectCollectionTrackKeysStatement,
  createSelectCollectionTracksStatement,
  createSelectDownloadedQualitiesStatement,
  createSelectSinglesStatement,
  createSelectTaskByTrackKeyStatement,
  createSelectTasksStatement,
  createSelectTrackByKeyStatement,
  createSyncCollectionTotalCountStatement,
  createTotalBytesStatement,
  createTotalTrackCountStatement,
  createUpdateCollectionTrackStatusStatement,
  createUpdateTaskMergeStatement,
  createUpdateTaskProgressStatement,
  createUpdateTaskTargetsStatement,
  createUpsertCollectionStatement,
  createUpsertCollectionTrackStatement,
  createUpsertTrackStatement,
} from './statements'

const QUALITY_RANK: Record<AnyListen.DownloadV2.DownloadQuality, number> = {
  '128k': 1,
  '320k': 2,
  flac: 3,
  flac24bit: 4,
}

const maxQuality = (
  a: AnyListen.DownloadV2.DownloadQuality,
  b: AnyListen.DownloadV2.DownloadQuality
): AnyListen.DownloadV2.DownloadQuality => (QUALITY_RANK[a] >= QUALITY_RANK[b] ? a : b)

const parseTargetCollections = (raw: string): string[] => {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

const isAudioReferenced = (audioFileKey: string): boolean => {
  return createCountAudioFileRefsStatement().get(audioFileKey)!.count > 0
}

const isCoverReferenced = (coverFileKey: string): boolean => {
  if (createCountCoverFileRefsInTracksStatement().get(coverFileKey)!.count > 0) return true
  return createCountCoverFileRefsInCollectionsStatement().get(coverFileKey)!.count > 0
}

const resolveLyricKey = (row: DownloadedTrackRow): string => {
  try {
    const parsed = JSON.parse(row.track_json) as { id?: unknown } | null
    if (parsed && typeof parsed.id === 'string' && parsed.id.trim().length > 0) {
      return parsed.id.trim()
    }
  } catch {
    // Fall back to stored music_id or track_key for malformed/minimal rows.
  }
  return row.music_id || row.track_key
}

const collectOrphansForTrackKeys = (trackKeys: string[]): AnyListen.DownloadV2.DownloadOrphanAsset[] => {
  const uniqueKeys = Array.from(new Set(trackKeys))
  const selectTrack = createSelectTrackByKeyStatement()
  const countCollectionRefs = createCountCollectionRefsForTrackStatement()
  const deleteTrack = createDeleteTrackStatement()
  const deleteLyric = createDeleteDownloadedLyricByMusicIdStatement()
  const orphans: AnyListen.DownloadV2.DownloadOrphanAsset[] = []

  for (const trackKey of uniqueKeys) {
    const row = selectTrack.get(trackKey)
    if (!row || row.is_single === 1) continue
    if (countCollectionRefs.get(trackKey)!.count > 0) continue

    deleteTrack.run(trackKey)
    deleteLyric.run(resolveLyricKey(row))

    const audioFileKey = isAudioReferenced(row.audio_file_key) ? null : row.audio_file_key
    const coverFileKey = row.cover_file_key && !isCoverReferenced(row.cover_file_key) ? row.cover_file_key : null
    orphans.push({
      trackKey: row.track_key,
      musicId: row.music_id,
      audioFileKey,
      coverFileKey,
    })
  }
  return orphans
}

const detachCollectionFromTaskRow = (row: DownloadTaskRow, collectionId: string, now: number) => {
  const current = parseTargetCollections(row.target_collections)
  if (!current.includes(collectionId)) return
  const next = current.filter((id) => id !== collectionId)
  if (row.target_single === 0 && next.length === 0) {
    createDeleteTaskStatement().run(row.task_id)
  } else {
    createUpdateTaskTargetsStatement().run({
      task_id: row.task_id,
      target_single: row.target_single,
      target_collections: JSON.stringify(next),
      updated_at: now,
    })
  }
}

export const querySingles = (): DownloadedTrackRow[] => createSelectSinglesStatement().all()

export const queryDownloadedQualities = (): Record<string, AnyListen.DownloadV2.DownloadQuality> => {
  const result: Record<string, AnyListen.DownloadV2.DownloadQuality> = {}
  for (const row of createSelectDownloadedQualitiesStatement().all()) {
    result[row.track_key] = row.actual_quality
  }
  return result
}

export const queryTotalTrackCount = (): number => createTotalTrackCountStatement().get()!.count

export const queryTotalBytes = (): number => createTotalBytesStatement().get()!.total

export const queryTrackByKey = (trackKey: string): DownloadedTrackRow | undefined => createSelectTrackByKeyStatement().get(trackKey)

export const upsertTrackRow = (row: DownloadedTrackRow): AnyListen.DownloadV2.DownloadReplacedAssets => {
  const db = getDB()
  return db.transaction((incoming: DownloadedTrackRow): AnyListen.DownloadV2.DownloadReplacedAssets => {
    const existing = createSelectTrackByKeyStatement().get(incoming.track_key)
    const isSingle = Boolean(existing?.is_single) || incoming.is_single === 1
    const singleAddedAt =
      incoming.is_single === 1
        ? incoming.single_added_at ?? existing?.single_added_at ?? incoming.updated_at
        : existing?.single_added_at ?? null
    const merged: DownloadedTrackRow = {
      ...incoming,
      album_name: incoming.album_name ?? existing?.album_name ?? null,
      interval: incoming.interval ?? existing?.interval ?? null,
      is_single: isSingle ? 1 : 0,
      has_lyric: Boolean(existing?.has_lyric) || incoming.has_lyric === 1 ? 1 : 0,
      cover_file_key: incoming.cover_file_key ?? existing?.cover_file_key ?? null,
      cover_url: incoming.cover_url ?? existing?.cover_url ?? null,
      single_added_at: singleAddedAt,
    }
    createUpsertTrackStatement().run(merged)

    let replacedAudioFileKey: string | null = null
    if (existing && existing.audio_file_key !== merged.audio_file_key && !isAudioReferenced(existing.audio_file_key)) {
      replacedAudioFileKey = existing.audio_file_key
    }
    let replacedCoverFileKey: string | null = null
    if (
      existing?.cover_file_key &&
      existing.cover_file_key !== merged.cover_file_key &&
      !isCoverReferenced(existing.cover_file_key)
    ) {
      replacedCoverFileKey = existing.cover_file_key
    }
    return {
      audioFileKey: replacedAudioFileKey,
      coverFileKey: replacedCoverFileKey,
    }
  })(row)
}

export const markTrackSingle = (trackKey: string, now: number): DownloadedTrackRow | undefined => {
  createMarkSingleStatement().run({ track_key: trackKey, now })
  return createSelectTrackByKeyStatement().get(trackKey)
}

export const removeSingleAndCollectOrphans = (trackKeys: string[]): AnyListen.DownloadV2.DownloadOrphanAsset[] => {
  if (trackKeys.length === 0) return []
  const db = getDB()
  const now = Date.now()
  return db.transaction((keys: string[]) => {
    const clearSingle = createClearSingleFlagStatement()
    const selectTask = createSelectTaskByTrackKeyStatement()
    const deleteTask = createDeleteTaskStatement()
    const updateTaskTargets = createUpdateTaskTargetsStatement()
    for (const trackKey of keys) {
      clearSingle.run({ track_key: trackKey, now })
      const task = selectTask.get(trackKey)
      if (task && task.target_single === 1) {
        const collections = parseTargetCollections(task.target_collections)
        if (collections.length === 0) {
          deleteTask.run(task.task_id)
        } else {
          updateTaskTargets.run({
            task_id: task.task_id,
            target_single: 0,
            target_collections: task.target_collections,
            updated_at: now,
          })
        }
      }
    }
    return collectOrphansForTrackKeys(keys)
  })(trackKeys)
}

export const queryCollections = (): DownloadCollectionRow[] => createSelectCollectionsStatement().all()

export const queryCollectionById = (collectionId: string): DownloadCollectionRow | undefined =>
  createSelectCollectionByIdStatement().get(collectionId)

export const queryAutoSyncCollectionByUserListId = (userListId: string): DownloadCollectionRow | undefined =>
  createSelectAutoSyncCollectionByUserListIdStatement().get(userListId)

export const upsertCollectionWithTracks = (
  col: Omit<DownloadCollectionRow, 'completed_count' | 'failed_count' | 'total_bytes'>,
  tracks: DownloadCollectionTrackRow[]
): void => {
  const db = getDB()
  db.transaction(() => {
    createUpsertCollectionStatement().run(col)
    const upsertTrack = createUpsertCollectionTrackStatement()
    for (const track of tracks) {
      upsertTrack.run(track)
    }
  })()
}

export const updateCollectionMetaRow = (
  collectionId: string,
  patch: {
    name?: string
    preferredQuality?: AnyListen.DownloadV2.DownloadQuality
    autoSync?: boolean
    totalCount?: number
    coverFileKey?: string | null
    coverUrl?: string | null
  }
): DownloadCollectionRow | undefined => {
  const sets: string[] = ['"updated_at" = @updated_at']
  const params: Record<string, string | number | null> = {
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
  getDB()
    .prepare(
      `UPDATE "main"."download_collections" SET ${sets.join(', ')} WHERE "collection_id" = @collection_id`
    )
    .run(params)
  return createSelectCollectionByIdStatement().get(collectionId)
}

export const queryCollectionTracks = (collectionId: string): DownloadCollectionTrackJoinedRow[] =>
  createSelectCollectionTracksStatement().all(collectionId)

export const updateCollectionTrackStatusRow = (
  collectionId: string,
  trackKey: string,
  status: AnyListen.DownloadV2.DownloadCollectionTrackStatus
): void => {
  createUpdateCollectionTrackStatusStatement().run({ collection_id: collectionId, track_key: trackKey, status })
}

export const removeCollectionAndCollectOrphans = (collectionId: string): AnyListen.DownloadV2.DownloadOrphanAsset[] => {
  const db = getDB()
  const now = Date.now()
  return db.transaction((targetCollectionId: string) => {
    const trackKeys = createSelectCollectionTrackKeysStatement()
      .all(targetCollectionId)
      .map((row) => row.track_key)
    createDeleteCollectionTracksStatement().run(targetCollectionId)
    createDeleteCollectionStatement().run(targetCollectionId)

    const tasks = createSelectTasksStatement().all()
    for (const task of tasks) {
      if (parseTargetCollections(task.target_collections).includes(targetCollectionId)) {
        detachCollectionFromTaskRow(task, targetCollectionId, now)
      }
    }

    return collectOrphansForTrackKeys(trackKeys)
  })(collectionId)
}

export const detachTrackFromCollectionAndCollectOrphans = (
  collectionId: string,
  trackKey: string
): AnyListen.DownloadV2.DownloadOrphanAsset[] => {
  const db = getDB()
  const now = Date.now()
  return db.transaction(() => {
    createDeleteSingleCollectionTrackStatement().run(collectionId, trackKey)
    createSyncCollectionTotalCountStatement().run({ collection_id: collectionId, now })
    const task = createSelectTaskByTrackKeyStatement().get(trackKey)
    if (task) {
      detachCollectionFromTaskRow(task, collectionId, now)
    }
    return collectOrphansForTrackKeys([trackKey])
  })()
}

export const queryTasks = (): DownloadTaskRow[] => createSelectTasksStatement().all()

export const upsertTaskRow = (row: DownloadTaskRow): DownloadTaskRow => {
  const db = getDB()
  return db.transaction((incoming: DownloadTaskRow): DownloadTaskRow => {
    const existing = createSelectTaskByTrackKeyStatement().get(incoming.track_key)
    if (!existing) {
      createInsertTaskStatement().run(incoming)
      return incoming
    }

    const mergedCollections = Array.from(
      new Set([...parseTargetCollections(existing.target_collections), ...parseTargetCollections(incoming.target_collections)])
    )
    const isActive = existing.status === 'resolving' || existing.status === 'downloading'
    const nextStatus: AnyListen.DownloadV2.DownloadTaskStatus = isActive
      ? existing.status
      : incoming.status === 'queued'
        ? 'queued'
        : existing.status

    const merged: DownloadTaskRow = {
      ...existing,
      music_id: incoming.music_id,
      source: incoming.source,
      name: incoming.name,
      singer: incoming.singer,
      track_json: incoming.track_json,
      requested_quality: maxQuality(existing.requested_quality, incoming.requested_quality),
      target_single: existing.target_single === 1 || incoming.target_single === 1 ? 1 : 0,
      target_collections: JSON.stringify(mergedCollections),
      status: nextStatus,
      progress_bytes: isActive ? existing.progress_bytes : incoming.progress_bytes,
      total_bytes: isActive ? existing.total_bytes : Math.max(existing.total_bytes, incoming.total_bytes),
      error_message: nextStatus === 'queued' ? null : existing.error_message,
      retry_count: nextStatus === 'queued' && existing.status === 'failed' ? 0 : existing.retry_count,
      allow_cellular: existing.allow_cellular === 1 || incoming.allow_cellular === 1 ? 1 : 0,
      updated_at: incoming.updated_at,
    }
    createUpdateTaskMergeStatement().run(merged)
    return merged
  })(row)
}

export const updateTaskProgressRow = (taskId: string, progressBytes: number, totalBytes: number): void => {
  createUpdateTaskProgressStatement().run({
    task_id: taskId,
    progress_bytes: progressBytes,
    total_bytes: totalBytes,
    updated_at: Date.now(),
  })
}

export const updateTaskStatusRow = (
  taskId: string,
  patch: {
    status: AnyListen.DownloadV2.DownloadTaskStatus
    errorMessage?: string | null
    retryCount?: number
    allowCellular?: boolean
    progressBytes?: number
    totalBytes?: number
  }
): void => {
  const sets: string[] = ['"status" = @status', '"updated_at" = @updated_at']
  const params: Record<string, string | number | null> = {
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
  getDB()
    .prepare(`UPDATE "main"."download_tasks" SET ${sets.join(', ')} WHERE "task_id" = @task_id`)
    .run(params)
}

export const deleteTaskRow = (taskId: string): void => {
  createDeleteTaskStatement().run(taskId)
}

export const resetInterruptedTaskRows = (): number => {
  return createResetInterruptedTasksStatement().run(Date.now()).changes
}
