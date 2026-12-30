import { API_PREFIX, DOWNLOAD_ASSET_PATH } from '@any-listen/common/constants'
import { buildRealPublicPath, buildVirtualPublicPath } from '@any-listen/common/tools'

import { onConnected, onRelease } from '@/modules/app/shared'
import { appState } from '@/modules/app/store/state'
import { createUnsubscriptionSet } from '@/shared'
import { getOverview, onStateChanged } from '@/shared/ipc/download'

export type DownloadModalRequest =
  | {
      kind: 'single'
      tracks: AnyListen.Music.MusicInfo[]
    }
  | {
      kind: 'collection'
      collection: AnyListen.DownloadV2.EnqueueCollectionMeta
      tracks: AnyListen.Music.MusicInfo[]
      autoSync?: boolean
      merge?: boolean
    }

const ACTIVE_TASK_STATUSES = new Set<AnyListen.DownloadV2.DownloadTaskStatus>([
  'queued',
  'resolving',
  'downloading',
  'waiting_wifi',
])

const createEmptyOverview = (): AnyListen.DownloadV2.DownloadOverview => ({
  singles: [],
  collections: [],
  tasks: [],
  totalBytes: 0,
})

let overview = $state<AnyListen.DownloadV2.DownloadOverview>(createEmptyOverview())
let modalRequest = $state<DownloadModalRequest | null>(null)
let loaded = $state(false)
let stateSeq = 0

const singlesByKey = $derived(new Map(overview.singles.map((track) => [track.trackKey, track])))
const collectionsById = $derived(new Map(overview.collections.map((collection) => [collection.collectionId, collection])))
const tasksByTrackKey = $derived(new Map(overview.tasks.map((task) => [task.trackKey, task])))
const activeTaskCount = $derived(overview.tasks.filter((task) => ACTIVE_TASK_STATUSES.has(task.status)).length)

export const buildTrackKey = (musicInfo: AnyListen.Music.MusicInfo): string => {
  const source = musicInfo.meta.source
  const musicId = musicInfo.meta.musicId || musicInfo.id
  return `${source}:${musicId}`
}

export const resolveDownloadCoverUrl = (coverFileKey?: string | null, fallbackUrl?: string | null): string => {
  const key = coverFileKey?.trim()
  if (key) {
    const basePath = import.meta.env.VITE_IS_WEB ? `${API_PREFIX}${DOWNLOAD_ASSET_PATH}` : DOWNLOAD_ASSET_PATH
    const host =
      appState.proxyServerHost || (import.meta.env.VITE_IS_WEB && import.meta.env.DEV ? 'http://localhost:9500' : '')
    if (host || import.meta.env.VITE_IS_WEB) {
      return buildRealPublicPath(buildVirtualPublicPath(basePath, `cover/${key}`), host)
    }
  }
  const fallback = fallbackUrl?.trim()
  if (!fallback) return ''
  return appState.proxyServerHost ? buildRealPublicPath(fallback, appState.proxyServerHost) : fallback
}

export const applyDownloadOverview = (next: AnyListen.DownloadV2.DownloadOverview): void => {
  stateSeq++
  overview = next
  loaded = true
}

export const refreshDownloadOverview = async (): Promise<void> => {
  const seq = stateSeq
  try {
    const next = await getOverview()
    if (seq !== stateSeq) return
    overview = next
    loaded = true
  } catch (err) {
    console.error('[download] Failed to refresh download overview:', err)
  }
}

export const resetDownloadStore = (): void => {
  stateSeq++
  overview = createEmptyOverview()
  modalRequest = null
  loaded = false
}

export const setDownloadModalRequest = (request: DownloadModalRequest | null): void => {
  modalRequest = request
}

/**
 * Returns the downloaded actual quality for a track from `downloadedQualities`
 * (covering both singles and playlist-only tracks), falling back to `singlesByKey`.
 */
export const getTrackDownloadedQuality = (trackKey: string): AnyListen.DownloadV2.DownloadQuality | null => {
  return overview.downloadedQualities?.[trackKey] ?? singlesByKey.get(trackKey)?.actualQuality ?? null
}

/**
 * Checks whether a track is downloaded locally across singles or collections.
 */
export const isTrackDownloaded = (trackKey: string): boolean => {
  return Boolean(overview.downloadedQualities?.[trackKey]) || singlesByKey.has(trackKey)
}

export const isTrackSingleDownloaded = (trackKey: string): boolean => {
  return Boolean(singlesByKey.get(trackKey)?.isSingle)
}

export const getCollectionDownloadState = (
  collectionId: string
): AnyListen.DownloadV2.DownloadCollectionRecord | null => {
  return collectionsById.get(collectionId) ?? null
}

export const downloadStore = {
  get overview() {
    return overview
  },
  get singlesByKey() {
    return singlesByKey
  },
  get collectionsById() {
    return collectionsById
  },
  get tasksByTrackKey() {
    return tasksByTrackKey
  },
  get activeTaskCount() {
    return activeTaskCount
  },
  get modalRequest() {
    return modalRequest
  },
  get loaded() {
    return loaded
  },
  isTrackDownloaded,
  getTrackDownloadedQuality,
  isTrackSingleDownloaded,
  getCollectionDownloadState,
  refresh: refreshDownloadOverview,
}

const unregistered = createUnsubscriptionSet()
let isInitialized = false

export const initDownloadStore = (): void => {
  if (isInitialized) return
  isInitialized = true

  onRelease(() => {
    unregistered.clear()
    resetDownloadStore()
  })
  onConnected(() => {
    unregistered.register((subscriptions) => {
      subscriptions.add(onStateChanged(applyDownloadOverview))
    })
    void refreshDownloadOverview()
  })
}
