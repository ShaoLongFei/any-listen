import { API_PREFIX, DOWNLOAD_ASSET_PATH } from '@koda/common/constants'
import { buildRealPublicPath, buildVirtualPublicPath } from '@koda/common/tools'

import { onConnected, onRelease } from '@/modules/app/shared'
import { appState } from '@/modules/app/store/state'
import { createUnsubscriptionSet } from '@/shared'
import { getOverview, onDownloadEvent } from '@/shared/ipc/download'

export type DownloadModalRequest =
  | {
      kind: 'single'
      tracks: Koda.Music.MusicInfo[]
    }
  | {
      kind: 'collection'
      collection: Koda.DownloadV2.EnqueueCollectionMeta
      tracks: Koda.Music.MusicInfo[]
      autoSync?: boolean
      merge?: boolean
    }

const ACTIVE_TASK_STATUSES = new Set<Koda.DownloadV2.DownloadTaskStatus>([
  'queued',
  'resolving',
  'downloading',
  'waiting_wifi',
])

const createEmptyOverview = (): Koda.DownloadV2.DownloadOverview => ({
  singles: [],
  collections: [],
  tasks: [],
  totalBytes: 0,
})

let overview = $state<Koda.DownloadV2.DownloadOverview>(createEmptyOverview())
let modalRequest = $state<DownloadModalRequest | null>(null)
let loaded = $state(false)
let stateSeq = 0

const singlesByKey = $derived(new Map(overview.singles.map((track) => [track.trackKey, track])))
const collectionsById = $derived(new Map(overview.collections.map((collection) => [collection.collectionId, collection])))
const tasksByTrackKey = $derived(new Map(overview.tasks.map((task) => [task.trackKey, task])))
const activeTaskCount = $derived(overview.tasks.filter((task) => ACTIVE_TASK_STATUSES.has(task.status)).length)

export { buildTrackKey } from './trackKey'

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

export const applyDownloadOverview = (next: Koda.DownloadV2.DownloadOverview): void => {
  stateSeq++
  overview = next
  loaded = true
}

export const applyDownloadEvent = (event: Koda.DownloadV2.DownloadEvent): void => {
  stateSeq++
  switch (event.type) {
    case 'overview_reset': {
      overview = event.overview
      loaded = true
      return
    }
    case 'task_progress': {
      let matched = false
      const nextTasks = overview.tasks.map((task) => {
        if (task.taskId !== event.taskId) return task
        matched = true
        return {
          ...task,
          progressBytes: event.progressBytes,
          totalBytes: event.totalBytes || task.totalBytes,
        }
      })
      if (matched) {
        overview = { ...overview, tasks: nextTasks }
      }
      return
    }
    case 'task_updated': {
      const idx = overview.tasks.findIndex((task) => task.taskId === event.task.taskId)
      const nextTasks =
        idx >= 0
          ? overview.tasks.map((task, i) => (i === idx ? event.task : task))
          : [...overview.tasks, event.task]
      overview = { ...overview, tasks: nextTasks }
      return
    }
    case 'track_completed': {
      const nextTasks = event.completedTaskId
        ? overview.tasks.filter((task) => task.taskId !== event.completedTaskId)
        : overview.tasks
      let nextSingles = overview.singles
      if (event.record.isSingle) {
        const existingIdx = overview.singles.findIndex((item) => item.trackKey === event.record.trackKey)
        nextSingles =
          existingIdx >= 0
            ? overview.singles.map((item, i) => (i === existingIdx ? event.record : item))
            : [event.record, ...overview.singles]
      }
      let nextCollections = overview.collections
      if (event.affectedCollections && event.affectedCollections.length > 0) {
        const byId = new Map(event.affectedCollections.map((col) => [col.collectionId, col]))
        nextCollections = overview.collections.map((col) => byId.get(col.collectionId) ?? col)
        for (const col of event.affectedCollections) {
          if (!overview.collections.some((existing) => existing.collectionId === col.collectionId)) {
            nextCollections = [...nextCollections, col]
          }
        }
      }
      const nextQualities: Record<string, Koda.DownloadV2.DownloadQuality> = {
        ...(overview.downloadedQualities ?? {}),
        ...(event.downloadedQualities ?? {}),
        [event.record.trackKey]: event.record.actualQuality,
      }
      overview = {
        ...overview,
        singles: nextSingles,
        collections: nextCollections,
        tasks: nextTasks,
        totalBytes: event.totalBytes,
        downloadedQualities: nextQualities,
      }
      loaded = true
      return
    }
    case 'collection_updated': {
      const idx = overview.collections.findIndex((col) => col.collectionId === event.collection.collectionId)
      const nextCollections =
        idx >= 0
          ? overview.collections.map((col, i) => (i === idx ? event.collection : col))
          : [event.collection, ...overview.collections]
      overview = { ...overview, collections: nextCollections }
      return
    }
  }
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
export const getTrackDownloadedQuality = (trackKey: string): Koda.DownloadV2.DownloadQuality | null => {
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
): Koda.DownloadV2.DownloadCollectionRecord | null => {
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
      subscriptions.add(onDownloadEvent(applyDownloadEvent))
    })
    void refreshDownloadOverview()
  })
}
