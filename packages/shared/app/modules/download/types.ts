import type { Readable } from 'node:stream'

import type { GlobalDownloadFilePool } from './filePool'

export interface ResolvedAudioStream {
  stream: Readable
  ext: string
  actualQuality: Koda.DownloadV2.DownloadQuality
  totalBytes?: number
}

export interface SharedCacheAudioMatch {
  filePath: string
  quality: Koda.DownloadV2.DownloadQuality
  ext: string
}

export interface FetchedCover {
  bytes: Uint8Array
  ext: string
}

export type MaybePromise<T> = T | Promise<T>

export interface DownloadDbAdapter {
  dlGetOverview: () => MaybePromise<Koda.DownloadV2.DownloadOverview>
  dlTotalTrackCount: () => MaybePromise<number>
  dlGetTrack: (trackKey: string) => MaybePromise<Koda.DownloadV2.DownloadedTrackRecord | null>
  dlUpsertTrack: (
    record: Koda.DownloadV2.DownloadedTrackRecord
  ) => MaybePromise<Koda.DownloadV2.DownloadReplacedAssets>
  dlMarkSingle: (trackKey: string, now?: number) => MaybePromise<Koda.DownloadV2.DownloadedTrackRecord | null>
  dlRemoveSingleAndCollectOrphans: (trackKeys: string[]) => MaybePromise<Koda.DownloadV2.DownloadOrphanAsset[]>
  dlUpsertCollection: (
    col: Koda.DownloadV2.DownloadCollectionRecord,
    tracks: Koda.DownloadV2.DownloadCollectionTrackRecord[]
  ) => MaybePromise<void>
  dlGetCollection: (collectionId: string) => MaybePromise<Koda.DownloadV2.DownloadCollectionRecord | null>
  dlUpdateCollectionMeta: (
    collectionId: string,
    patch: {
      name?: string
      preferredQuality?: Koda.DownloadV2.DownloadQuality
      autoSync?: boolean
      totalCount?: number
      coverFileKey?: string | null
      coverUrl?: string | null
    }
  ) => MaybePromise<Koda.DownloadV2.DownloadCollectionRecord | null>
  dlGetCollectionTracks: (
    collectionId: string
  ) => MaybePromise<Koda.DownloadV2.DownloadCollectionTrackRecord[]>
  dlUpdateCollectionTrackStatus: (
    collectionId: string,
    trackKey: string,
    status: Koda.DownloadV2.DownloadCollectionTrackStatus
  ) => MaybePromise<void>
  dlFindAutoSyncCollectionByUserListId: (
    userListId: string
  ) => MaybePromise<Koda.DownloadV2.DownloadCollectionRecord | null>
  dlRemoveCollectionAndCollectOrphans: (collectionId: string) => MaybePromise<Koda.DownloadV2.DownloadOrphanAsset[]>
  dlDetachTrackFromCollectionAndCollectOrphans: (
    collectionId: string,
    trackKey: string
  ) => MaybePromise<Koda.DownloadV2.DownloadOrphanAsset[]>
  dlUpsertTask: (task: Koda.DownloadV2.DownloadTaskRecord) => MaybePromise<Koda.DownloadV2.DownloadTaskRecord>
  dlUpdateTaskProgress: (taskId: string, progressBytes: number, totalBytes: number) => MaybePromise<void>
  dlUpdateTaskStatus: (
    taskId: string,
    patch: {
      status: Koda.DownloadV2.DownloadTaskStatus
      errorMessage?: string | null
      retryCount?: number
      allowCellular?: boolean
      progressBytes?: number
      totalBytes?: number
    }
  ) => MaybePromise<void>
  dlDeleteTask: (taskId: string) => MaybePromise<void>
  dlListTasks: () => MaybePromise<Koda.DownloadV2.DownloadTaskRecord[]>
  dlResetInterruptedTasks: () => MaybePromise<number>
  saveDownloadedLyric: (id: string, lyricInfo: Koda.Music.LyricInfo) => MaybePromise<void>
}

export interface DownloadDependencies {
  runInScope: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  db: DownloadDbAdapter
  filePool: GlobalDownloadFilePool
  resolveAudioStream: (
    track: Koda.Music.MusicInfo,
    quality: Koda.DownloadV2.DownloadQuality,
    signal: AbortSignal
  ) => Promise<ResolvedAudioStream | null>
  resolveCoverUrl?: (track: Koda.Music.MusicInfo, signal: AbortSignal) => Promise<string | null>
  fetchCover?: (url: string, signal: AbortSignal) => Promise<FetchedCover | null>
  fetchLyric?: (track: Koda.Music.MusicInfo) => Promise<Koda.Music.LyricInfo | null>
  findSharedCacheAudio?: (
    track: Koda.Music.MusicInfo,
    minQuality: Koda.DownloadV2.DownloadQuality
  ) => Promise<SharedCacheAudioMatch | null>
  getFreeDiskBytes?: () => Promise<number>
  maxConcurrent?: number
  retryDelayMs?: number
  emitThrottleMs?: number
  minFreeDiskBytes?: number
  foregroundDeferMaxMs?: number
}

export type DownloadStateListener = (scope: string, overview: Koda.DownloadV2.DownloadOverview) => void
