declare namespace Koda {
  namespace DownloadV2 {
    type DownloadQuality = '128k' | '320k' | 'flac' | 'flac24bit'

    type DownloadTaskStatus = 'queued' | 'resolving' | 'downloading' | 'paused' | 'waiting_wifi' | 'failed'

    type DownloadCollectionKind = 'user' | 'online' | 'chart'

    type DownloadCollectionTrackStatus = 'queued' | 'downloading' | 'completed' | 'failed'

    interface DownloadedTrackRecord {
      trackKey: string
      musicId: string
      source: string
      name: string
      singer: string
      albumName?: string | null
      interval?: string | null
      trackJson: string
      isSingle: boolean
      requestedQuality: DownloadQuality
      actualQuality: DownloadQuality
      audioFileKey: string
      audioExt: string
      audioSizeBytes: number
      coverFileKey?: string | null
      coverSizeBytes?: number
      coverUrl?: string | null
      hasLyric: boolean
      singleAddedAt?: number | null
      downloadedAt: number
      updatedAt: number
      fileMissing?: boolean
    }

    interface DownloadCollectionRecord {
      collectionId: string
      kind: DownloadCollectionKind
      sourceListId: string
      sourcePlatform?: string | null
      name: string
      author?: string | null
      description?: string | null
      coverFileKey?: string | null
      coverUrl?: string | null
      preferredQuality: DownloadQuality
      autoSync: boolean
      totalCount: number
      createdAt: number
      updatedAt: number
      completedCount?: number
      failedCount?: number
      totalBytes?: number
    }

    interface DownloadCollectionTrackRecord {
      collectionId: string
      trackKey: string
      position: number
      trackJson: string
      status: DownloadCollectionTrackStatus
      addedAt: number
      track?: DownloadedTrackRecord | null
    }

    interface DownloadTaskRecord {
      taskId: string
      trackKey: string
      musicId: string
      source: string
      name: string
      singer: string
      trackJson: string
      requestedQuality: DownloadQuality
      targetSingle: boolean
      targetCollections: string[]
      status: DownloadTaskStatus
      progressBytes: number
      totalBytes: number
      errorMessage?: string | null
      retryCount: number
      allowCellular: boolean
      createdAt: number
      updatedAt: number
    }

    interface DownloadOrphanAsset {
      trackKey: string
      musicId: string
      audioFileKey: string | null
      coverFileKey: string | null
    }

    interface DownloadReplacedAssets {
      audioFileKey: string | null
      coverFileKey: string | null
    }

    interface DownloadOverview {
      singles: DownloadedTrackRecord[]
      collections: DownloadCollectionRecord[]
      tasks: DownloadTaskRecord[]
      totalBytes: number
      downloadedQualities?: Record<string, DownloadQuality>
    }

    interface EnqueueTracksRequest {
      tracks: Music.MusicInfo[]
      quality: DownloadQuality
      asSingle?: boolean
    }

    interface EnqueueCollectionMeta {
      collectionId: string
      kind: DownloadCollectionKind
      sourceListId: string
      sourcePlatform?: string | null
      name: string
      author?: string | null
      description?: string | null
      coverUrl?: string | null
    }

    interface EnqueueCollectionRequest {
      collection: EnqueueCollectionMeta
      tracks: Music.MusicInfo[]
      quality: DownloadQuality
      autoSync?: boolean
      /** Append only new tracks into an existing collection while preserving existing tracks, positions, and statuses. */
      merge?: boolean
    }
  }
}
