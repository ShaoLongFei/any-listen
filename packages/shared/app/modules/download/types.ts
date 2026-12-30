import type { Readable } from 'node:stream'

import type { GlobalDownloadFilePool } from './filePool'

export interface ResolvedAudioStream {
  stream: Readable
  ext: string
  actualQuality: AnyListen.DownloadV2.DownloadQuality
  totalBytes?: number
}

export interface SharedCacheAudioMatch {
  filePath: string
  quality: AnyListen.DownloadV2.DownloadQuality
  ext: string
}

export interface FetchedCover {
  bytes: Uint8Array
  ext: string
}

export type MaybePromise<T> = T | Promise<T>

export interface DownloadDbAdapter {
  dlGetOverview: () => MaybePromise<AnyListen.DownloadV2.DownloadOverview>
  dlTotalTrackCount: () => MaybePromise<number>
  dlGetTrack: (trackKey: string) => MaybePromise<AnyListen.DownloadV2.DownloadedTrackRecord | null>
  dlUpsertTrack: (
    record: AnyListen.DownloadV2.DownloadedTrackRecord
  ) => MaybePromise<AnyListen.DownloadV2.DownloadReplacedAssets>
  dlMarkSingle: (trackKey: string, now?: number) => MaybePromise<AnyListen.DownloadV2.DownloadedTrackRecord | null>
  dlRemoveSingleAndCollectOrphans: (trackKeys: string[]) => MaybePromise<AnyListen.DownloadV2.DownloadOrphanAsset[]>
  dlUpsertCollection: (
    col: AnyListen.DownloadV2.DownloadCollectionRecord,
    tracks: AnyListen.DownloadV2.DownloadCollectionTrackRecord[]
  ) => MaybePromise<void>
  dlGetCollection: (collectionId: string) => MaybePromise<AnyListen.DownloadV2.DownloadCollectionRecord | null>
  dlUpdateCollectionMeta: (
    collectionId: string,
    patch: {
      name?: string
      preferredQuality?: AnyListen.DownloadV2.DownloadQuality
      autoSync?: boolean
      totalCount?: number
      coverFileKey?: string | null
      coverUrl?: string | null
    }
  ) => MaybePromise<AnyListen.DownloadV2.DownloadCollectionRecord | null>
  dlGetCollectionTracks: (
    collectionId: string
  ) => MaybePromise<AnyListen.DownloadV2.DownloadCollectionTrackRecord[]>
  dlUpdateCollectionTrackStatus: (
    collectionId: string,
    trackKey: string,
    status: AnyListen.DownloadV2.DownloadCollectionTrackStatus
  ) => MaybePromise<void>
  dlFindAutoSyncCollectionByUserListId: (
    userListId: string
  ) => MaybePromise<AnyListen.DownloadV2.DownloadCollectionRecord | null>
  dlRemoveCollectionAndCollectOrphans: (collectionId: string) => MaybePromise<AnyListen.DownloadV2.DownloadOrphanAsset[]>
  dlDetachTrackFromCollectionAndCollectOrphans: (
    collectionId: string,
    trackKey: string
  ) => MaybePromise<AnyListen.DownloadV2.DownloadOrphanAsset[]>
  dlUpsertTask: (task: AnyListen.DownloadV2.DownloadTaskRecord) => MaybePromise<AnyListen.DownloadV2.DownloadTaskRecord>
  dlUpdateTaskProgress: (taskId: string, progressBytes: number, totalBytes: number) => MaybePromise<void>
  dlUpdateTaskStatus: (
    taskId: string,
    patch: {
      status: AnyListen.DownloadV2.DownloadTaskStatus
      errorMessage?: string | null
      retryCount?: number
      allowCellular?: boolean
      progressBytes?: number
      totalBytes?: number
    }
  ) => MaybePromise<void>
  dlDeleteTask: (taskId: string) => MaybePromise<void>
  dlListTasks: () => MaybePromise<AnyListen.DownloadV2.DownloadTaskRecord[]>
  dlResetInterruptedTasks: () => MaybePromise<number>
  saveDownloadedLyric: (id: string, lyricInfo: AnyListen.Music.LyricInfo) => MaybePromise<void>
}

export interface DownloadDependencies {
  runInScope: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  db: DownloadDbAdapter
  filePool: GlobalDownloadFilePool
  resolveAudioStream: (
    track: AnyListen.Music.MusicInfo,
    quality: AnyListen.DownloadV2.DownloadQuality,
    signal: AbortSignal
  ) => Promise<ResolvedAudioStream | null>
  resolveCoverUrl?: (track: AnyListen.Music.MusicInfo, signal: AbortSignal) => Promise<string | null>
  fetchCover?: (url: string, signal: AbortSignal) => Promise<FetchedCover | null>
  fetchLyric?: (track: AnyListen.Music.MusicInfo) => Promise<AnyListen.Music.LyricInfo | null>
  findSharedCacheAudio?: (
    track: AnyListen.Music.MusicInfo,
    minQuality: AnyListen.DownloadV2.DownloadQuality
  ) => Promise<SharedCacheAudioMatch | null>
  getFreeDiskBytes?: () => Promise<number>
  maxConcurrent?: number
  retryDelayMs?: number
  emitThrottleMs?: number
  minFreeDiskBytes?: number
  foregroundDeferMaxMs?: number
}

export type DownloadStateListener = (scope: string, overview: AnyListen.DownloadV2.DownloadOverview) => void
