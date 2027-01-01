import type {
  CONTRACT_CONSTANTS,
  ContractDownloadTaskStatus,
} from '@koda/common/generatedConstants'

import type { PlatformId, Track, TrackId } from './track'

export type DownloadQuality = (typeof CONTRACT_CONSTANTS.downloadQuality.downloadableQualities)[number]
export type DownloadTaskStatus = ContractDownloadTaskStatus
export type DownloadCollectionKind = 'user' | 'online' | 'chart'
export type DownloadCollectionTrackStatus = 'queued' | 'downloading' | 'completed' | 'failed'

export interface DownloadedTrack {
  readonly trackId: TrackId
  readonly isSingle: boolean
  readonly requestedQuality: DownloadQuality
  readonly actualQuality: DownloadQuality
  readonly audioFileKey: string
  readonly audioExt: string
  readonly audioSizeBytes: number
  readonly coverFileKey: string | null
  readonly coverSizeBytes: number
  readonly hasLyric: boolean
  readonly singleAddedAt: number | null
  readonly downloadedAt: number
  readonly updatedAt: number
  readonly fileMissing?: boolean
}

export interface DownloadCollection {
  readonly collectionId: string
  readonly kind: DownloadCollectionKind
  readonly sourceListId: string
  readonly sourcePlatform: PlatformId | null
  readonly name: string
  readonly author: string | null
  readonly description: string | null
  readonly coverFileKey: string | null
  readonly coverUrl: string | null
  readonly preferredQuality: DownloadQuality
  readonly autoSync: boolean
  readonly totalCount: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly completedCount?: number
  readonly failedCount?: number
  readonly totalBytes?: number
}

export interface DownloadCollectionTrack {
  readonly collectionId: string
  readonly trackId: TrackId
  readonly position: number
  readonly status: DownloadCollectionTrackStatus
  readonly addedAt: number
}

export interface DownloadTask {
  readonly taskId: string
  readonly trackId: TrackId
  readonly requestedQuality: DownloadQuality
  readonly targetSingle: boolean
  readonly targetCollectionIds: readonly string[]
  readonly status: DownloadTaskStatus
  readonly progressBytes: number
  readonly totalBytes: number
  readonly errorMessage: string | null
  readonly retryCount: number
  readonly allowCellular: boolean
  readonly createdAt: number
  readonly updatedAt: number
}

export interface DownloadOverviewSnapshot {
  readonly tracks: Readonly<Record<TrackId, Track>>
  readonly singles: readonly DownloadedTrack[]
  readonly collections: readonly DownloadCollection[]
  readonly tasks: readonly DownloadTask[]
  readonly totalBytes: number
  readonly downloadedQualities: Readonly<Record<TrackId, DownloadQuality>>
}

export type DownloadEvent =
  | {
      readonly type: 'task_progress'
      readonly taskId: string
      readonly trackId: TrackId
      readonly progressBytes: number
      readonly totalBytes: number
    }
  | {
      readonly type: 'task_updated'
      readonly task: DownloadTask
      readonly track?: Track
    }
  | {
      readonly type: 'task_removed'
      readonly taskId: string
    }
  | {
      readonly type: 'track_completed'
      readonly downloaded: DownloadedTrack
      readonly track: Track
    }
  | {
      readonly type: 'track_removed'
      readonly trackId: TrackId
    }
  | {
      readonly type: 'collection_updated'
      readonly collection: DownloadCollection
    }
  | {
      readonly type: 'collection_removed'
      readonly collectionId: string
    }
  | {
      readonly type: 'overview_reset'
      readonly overview: DownloadOverviewSnapshot
    }
