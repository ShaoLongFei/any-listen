import {
  deleteTaskRow,
  detachTrackFromCollectionAndCollectOrphans,
  markTrackSingle,
  queryAutoSyncCollectionByUserListId,
  queryCollectionById,
  queryCollections,
  queryCollectionTracks,
  queryDownloadedQualities,
  querySingles,
  queryTasks,
  queryTotalBytes,
  queryTotalTrackCount,
  queryTrackByKey,
  removeCollectionAndCollectOrphans,
  removeSingleAndCollectOrphans,
  resetInterruptedTaskRows,
  updateCollectionMetaRow,
  updateCollectionTrackStatusRow,
  updateTaskProgressRow,
  updateTaskStatusRow,
  upsertCollectionWithTracks,
  upsertTaskRow,
  upsertTrackRow,
} from './dbHelper'
import type {
  DownloadCollectionRow,
  DownloadCollectionTrackJoinedRow,
  DownloadCollectionTrackRow,
  DownloadedTrackRow,
  DownloadTaskRow,
} from './statements'

const toTrackRecord = (row: DownloadedTrackRow): AnyListen.DownloadV2.DownloadedTrackRecord => ({
  trackKey: row.track_key,
  musicId: row.music_id,
  source: row.source,
  name: row.name,
  singer: row.singer,
  albumName: row.album_name,
  interval: row.interval,
  trackJson: row.track_json,
  isSingle: row.is_single === 1,
  requestedQuality: row.requested_quality,
  actualQuality: row.actual_quality,
  audioFileKey: row.audio_file_key,
  audioExt: row.audio_ext,
  audioSizeBytes: row.audio_size_bytes,
  coverFileKey: row.cover_file_key,
  coverUrl: row.cover_url,
  hasLyric: row.has_lyric === 1,
  singleAddedAt: row.single_added_at,
  downloadedAt: row.downloaded_at,
  updatedAt: row.updated_at,
})

const toTrackRow = (record: AnyListen.DownloadV2.DownloadedTrackRecord): DownloadedTrackRow => ({
  track_key: record.trackKey,
  music_id: record.musicId,
  source: record.source,
  name: record.name,
  singer: record.singer,
  album_name: record.albumName ?? null,
  interval: record.interval ?? null,
  track_json: record.trackJson,
  is_single: record.isSingle ? 1 : 0,
  requested_quality: record.requestedQuality,
  actual_quality: record.actualQuality,
  audio_file_key: record.audioFileKey,
  audio_ext: record.audioExt,
  audio_size_bytes: record.audioSizeBytes,
  cover_file_key: record.coverFileKey ?? null,
  cover_url: record.coverUrl ?? null,
  has_lyric: record.hasLyric ? 1 : 0,
  single_added_at: record.singleAddedAt ?? null,
  downloaded_at: record.downloadedAt,
  updated_at: record.updatedAt,
})

const toCollectionRecord = (row: DownloadCollectionRow): AnyListen.DownloadV2.DownloadCollectionRecord => ({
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

const toCollectionRow = (
  col: AnyListen.DownloadV2.DownloadCollectionRecord
): Omit<DownloadCollectionRow, 'completed_count' | 'failed_count' | 'total_bytes'> => ({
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
  updated_at: col.updatedAt,
})

const toCollectionTrackRecord = (
  row: DownloadCollectionTrackJoinedRow
): AnyListen.DownloadV2.DownloadCollectionTrackRecord => ({
  collectionId: row.collection_id,
  trackKey: row.track_key,
  position: row.position,
  trackJson: row.track_json,
  status: row.status,
  addedAt: row.added_at,
  track:
    row.t_track_key != null
      ? toTrackRecord({
          track_key: row.t_track_key,
          music_id: row.t_music_id!,
          source: row.t_source!,
          name: row.t_name!,
          singer: row.t_singer!,
          album_name: row.t_album_name,
          interval: row.t_interval,
          track_json: row.t_track_json!,
          is_single: row.t_is_single!,
          requested_quality: row.t_requested_quality!,
          actual_quality: row.t_actual_quality!,
          audio_file_key: row.t_audio_file_key!,
          audio_ext: row.t_audio_ext!,
          audio_size_bytes: row.t_audio_size_bytes!,
          cover_file_key: row.t_cover_file_key,
          cover_url: row.t_cover_url,
          has_lyric: row.t_has_lyric!,
          single_added_at: row.t_single_added_at,
          downloaded_at: row.t_downloaded_at!,
          updated_at: row.t_updated_at!,
        })
      : null,
})

const toCollectionTrackRow = (
  track: AnyListen.DownloadV2.DownloadCollectionTrackRecord
): DownloadCollectionTrackRow => ({
  collection_id: track.collectionId,
  track_key: track.trackKey,
  position: track.position,
  track_json: track.trackJson,
  status: track.status,
  added_at: track.addedAt,
})

const parseTargetCollections = (raw: string): string[] => {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

const toTaskRecord = (row: DownloadTaskRow): AnyListen.DownloadV2.DownloadTaskRecord => ({
  taskId: row.task_id,
  trackKey: row.track_key,
  musicId: row.music_id,
  source: row.source,
  name: row.name,
  singer: row.singer,
  trackJson: row.track_json,
  requestedQuality: row.requested_quality,
  targetSingle: row.target_single === 1,
  targetCollections: parseTargetCollections(row.target_collections),
  status: row.status,
  progressBytes: row.progress_bytes,
  totalBytes: row.total_bytes,
  errorMessage: row.error_message,
  retryCount: row.retry_count,
  allowCellular: row.allow_cellular === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const toTaskRow = (task: AnyListen.DownloadV2.DownloadTaskRecord): DownloadTaskRow => ({
  task_id: task.taskId,
  track_key: task.trackKey,
  music_id: task.musicId,
  source: task.source,
  name: task.name,
  singer: task.singer,
  track_json: task.trackJson,
  requested_quality: task.requestedQuality,
  target_single: task.targetSingle ? 1 : 0,
  target_collections: JSON.stringify(task.targetCollections),
  status: task.status,
  progress_bytes: task.progressBytes,
  total_bytes: task.totalBytes,
  error_message: task.errorMessage ?? null,
  retry_count: task.retryCount,
  allow_cellular: task.allowCellular ? 1 : 0,
  created_at: task.createdAt,
  updated_at: task.updatedAt,
})

export const dlGetOverview = (): AnyListen.DownloadV2.DownloadOverview => ({
  singles: querySingles().map(toTrackRecord),
  collections: queryCollections().map(toCollectionRecord),
  tasks: queryTasks().map(toTaskRecord),
  totalBytes: queryTotalBytes(),
  downloadedQualities: queryDownloadedQualities(),
})

export const dlTotalTrackCount = (): number => queryTotalTrackCount()

export const dlGetTrack = (trackKey: string): AnyListen.DownloadV2.DownloadedTrackRecord | null => {
  const row = queryTrackByKey(trackKey)
  return row ? toTrackRecord(row) : null
}

export const dlUpsertTrack = (
  record: AnyListen.DownloadV2.DownloadedTrackRecord
): AnyListen.DownloadV2.DownloadReplacedAssets => upsertTrackRow(toTrackRow(record))

export const dlMarkSingle = (
  trackKey: string,
  now = Date.now()
): AnyListen.DownloadV2.DownloadedTrackRecord | null => {
  const row = markTrackSingle(trackKey, now)
  return row ? toTrackRecord(row) : null
}

export const dlRemoveSingleAndCollectOrphans = (
  trackKeys: string[]
): AnyListen.DownloadV2.DownloadOrphanAsset[] => removeSingleAndCollectOrphans(trackKeys)

export const dlUpsertCollection = (
  col: AnyListen.DownloadV2.DownloadCollectionRecord,
  tracks: AnyListen.DownloadV2.DownloadCollectionTrackRecord[]
): void => upsertCollectionWithTracks(toCollectionRow(col), tracks.map(toCollectionTrackRow))

export const dlGetCollection = (
  collectionId: string
): AnyListen.DownloadV2.DownloadCollectionRecord | null => {
  const row = queryCollectionById(collectionId)
  return row ? toCollectionRecord(row) : null
}

export const dlUpdateCollectionMeta = (
  collectionId: string,
  patch: {
    name?: string
    preferredQuality?: AnyListen.DownloadV2.DownloadQuality
    autoSync?: boolean
    totalCount?: number
    coverFileKey?: string | null
    coverUrl?: string | null
  }
): AnyListen.DownloadV2.DownloadCollectionRecord | null => {
  const row = updateCollectionMetaRow(collectionId, patch)
  return row ? toCollectionRecord(row) : null
}

export const dlGetCollectionTracks = (
  collectionId: string
): AnyListen.DownloadV2.DownloadCollectionTrackRecord[] =>
  queryCollectionTracks(collectionId).map(toCollectionTrackRecord)

export const dlUpdateCollectionTrackStatus = (
  collectionId: string,
  trackKey: string,
  status: AnyListen.DownloadV2.DownloadCollectionTrackStatus
): void => updateCollectionTrackStatusRow(collectionId, trackKey, status)

export const dlFindAutoSyncCollectionByUserListId = (
  userListId: string
): AnyListen.DownloadV2.DownloadCollectionRecord | null => {
  const row = queryAutoSyncCollectionByUserListId(userListId)
  return row ? toCollectionRecord(row) : null
}

export const dlRemoveCollectionAndCollectOrphans = (
  collectionId: string
): AnyListen.DownloadV2.DownloadOrphanAsset[] => removeCollectionAndCollectOrphans(collectionId)

export const dlDetachTrackFromCollectionAndCollectOrphans = (
  collectionId: string,
  trackKey: string
): AnyListen.DownloadV2.DownloadOrphanAsset[] =>
  detachTrackFromCollectionAndCollectOrphans(collectionId, trackKey)

export const dlUpsertTask = (
  task: AnyListen.DownloadV2.DownloadTaskRecord
): AnyListen.DownloadV2.DownloadTaskRecord => toTaskRecord(upsertTaskRow(toTaskRow(task)))

export const dlUpdateTaskProgress = (taskId: string, progressBytes: number, totalBytes: number): void =>
  updateTaskProgressRow(taskId, progressBytes, totalBytes)

export const dlUpdateTaskStatus = (
  taskId: string,
  patch: {
    status: AnyListen.DownloadV2.DownloadTaskStatus
    errorMessage?: string | null
    retryCount?: number
    allowCellular?: boolean
    progressBytes?: number
    totalBytes?: number
  }
): void => updateTaskStatusRow(taskId, patch)

export const dlDeleteTask = (taskId: string): void => deleteTaskRow(taskId)

export const dlListTasks = (): AnyListen.DownloadV2.DownloadTaskRecord[] => queryTasks().map(toTaskRecord)

export const dlResetInterruptedTasks = (): number => resetInterruptedTaskRows()
