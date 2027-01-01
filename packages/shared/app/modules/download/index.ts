import fs from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'

import { MEDIA_FILE_TYPES, PIC_FILE_TYPES } from '@koda/common/constants'
import { getFileType } from '@koda/common/tools'

import { getCurrentAccountScope, isDefaultAccountScope, runInAccountScope } from '../../common/accountScope'
import { musicListEvent } from '../musicList/event'
import { proxyServerState } from '../proxyServer'
import { getMusicLyric } from '../resources/lyric'
import { getMusicPic } from '../resources/musicPic'
import { getMusicUrl } from '../resources/musicUrl'
import type { DBServiceTypes } from '../worker/utils'
import { GlobalDownloadFilePool } from './filePool'
import { DownloadManager } from './manager'
import { setDownloadAssetRuntime } from './playbackAsset'
import { buildDownloadTrackKey, qualityRank } from './quality'
import { attachPlaylistDownloadSync, type PlaylistListEventsLike } from './syncHook'
import type {
  DownloadDbAdapter,
  DownloadDependencies,
  DownloadEventListener,
  FetchedCover,
  ResolvedAudioStream,
  SharedCacheAudioMatch,
} from './types'

export interface InitDownloadModuleOptions {
  downloadsRootDir: string
  dbService: DBServiceTypes
  listEvents?: PlaylistListEventsLike
  resolveAudioStream?: DownloadDependencies['resolveAudioStream']
  resolveCoverUrl?: DownloadDependencies['resolveCoverUrl']
  fetchCover?: DownloadDependencies['fetchCover']
  fetchLyric?: DownloadDependencies['fetchLyric']
  findSharedCacheAudio?: DownloadDependencies['findSharedCacheAudio']
  getFreeDiskBytes?: DownloadDependencies['getFreeDiskBytes']
  maxConcurrent?: number
  retryDelayMs?: number
  emitThrottleMs?: number
  minFreeDiskBytes?: number
  foregroundDeferMaxMs?: number
  warn?: (message: string) => void
  onSyncError?: (error: unknown) => void
}

const AUDIO_CONTENT_TYPE_EXT: Record<string, string> = {
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
}

const IMAGE_CONTENT_TYPE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const isDownloadQuality = (quality: string | undefined | null): quality is Koda.DownloadV2.DownloadQuality =>
  quality === '128k' || quality === '320k' || quality === 'flac' || quality === 'flac24bit'

const extractUrlExt = (url: string, allowed: readonly string[]): string | null => {
  try {
    const pathname = new URL(url).pathname
    const match = pathname.match(/\.([a-z0-9]{2,5})$/i)
    const ext = match?.[1]?.toLowerCase()
    return ext && allowed.includes(ext) ? ext : null
  } catch {
    return null
  }
}

const normalizeResolvedQuality = (
  resolved: string | undefined,
  fallback: Koda.DownloadV2.DownloadQuality
): Koda.DownloadV2.DownloadQuality => {
  if (isDownloadQuality(resolved)) return resolved
  if (resolved === '192k') return '128k'
  if (resolved === 'wav' || resolved === 'dolby') return 'flac'
  if (resolved === 'master') return 'flac24bit'
  return fallback
}

const inferAudioExt = (contentType: string, url: string, quality: Koda.DownloadV2.DownloadQuality): string => {
  const fromMime = AUDIO_CONTENT_TYPE_EXT[contentType]
  if (fromMime) return fromMime
  const fromUrl = extractUrlExt(url, MEDIA_FILE_TYPES)
  if (fromUrl) return fromUrl
  return getFileType(quality)
}

const inferCoverExt = (contentType: string, url: string): string => {
  const fromMime = IMAGE_CONTENT_TYPE_EXT[contentType]
  if (fromMime) return fromMime
  const fromUrl = extractUrlExt(url, PIC_FILE_TYPES)
  if (fromUrl) return fromUrl === 'jpeg' ? 'jpg' : fromUrl
  return 'jpg'
}

const defaultResolveAudioStream = async (
  track: Koda.Music.MusicInfo,
  quality: Koda.DownloadV2.DownloadQuality,
  signal: AbortSignal
): Promise<ResolvedAudioStream | null> => {
  const result = await getMusicUrl({
    musicInfo: track,
    quality,
    type: getFileType(quality),
  })
  if (!result?.url || !/^https?:\/\//i.test(result.url)) return null

  const response = await fetch(result.url, { signal })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Audio request failed (${response.status})`)
  }
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (
    contentType &&
    (contentType.startsWith('text/') || contentType === 'application/json' || contentType === 'application/xml')
  ) {
    await response.body.cancel().catch(() => {})
    throw new Error(`Unexpected audio content-type: ${contentType}`)
  }

  const rawLength = Number(response.headers.get('content-length') ?? 0)
  const totalBytes = Number.isFinite(rawLength) && rawLength > 0 ? rawLength : undefined
  const actualQuality = normalizeResolvedQuality(result.quality, quality)
  const ext = inferAudioExt(contentType, result.url, actualQuality)
  const stream = Readable.fromWeb(response.body as unknown as NodeWebReadableStream<Uint8Array>)

  return {
    stream,
    ext,
    actualQuality,
    totalBytes,
  }
}

const MAX_COVER_BYTES = 10 * 1024 * 1024

const defaultResolveCoverUrl = async (track: Koda.Music.MusicInfo): Promise<string | null> => {
  try {
    const pic = await getMusicPic({ musicInfo: track })
    return typeof pic === 'string' && /^https?:\/\//i.test(pic.trim()) ? pic.trim() : null
  } catch {
    return null
  }
}

const defaultFetchCover = async (url: string, signal: AbortSignal): Promise<FetchedCover | null> => {
  if (!/^https?:\/\//i.test(url)) return null
  const response = await fetch(url, { signal })
  if (!response.ok) return null
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (contentType && !contentType.startsWith('image/')) return null
  const contentLength = Number(response.headers.get('content-length') ?? 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > MAX_COVER_BYTES) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) return null
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return {
    bytes,
    ext: inferCoverExt(contentType, url),
  }
}

const defaultFetchLyric = async (track: Koda.Music.MusicInfo): Promise<Koda.Music.LyricInfo | null> => {
  try {
    const lyric = await getMusicLyric({ musicInfo: track })
    return lyric?.lyric?.trim() ? lyric : null
  } catch {
    return null
  }
}

const defaultFindSharedCacheAudio = async (
  track: Koda.Music.MusicInfo,
  minQuality: Koda.DownloadV2.DownloadQuality
): Promise<SharedCacheAudioMatch | null> => {
  const cache = proxyServerState.sharedCache
  const trackKey = buildDownloadTrackKey(track)
  const minRank = qualityRank(minQuality)
  let best: { match: SharedCacheAudioMatch; rank: number } | null = null

  for (const summary of cache.listEntries()) {
    if (summary.status !== 'complete' || summary.trackKey !== trackKey) continue
    if (!isDownloadQuality(summary.quality)) continue
    const rank = qualityRank(summary.quality)
    if (rank < minRank) continue
    if (best && rank <= best.rank) continue
    const entry = cache.get(summary.key)
    if (!entry?.filePath) continue
    try {
      const stat = await fs.stat(entry.filePath)
      if (!stat.isFile() || stat.size <= 0) continue
    } catch {
      continue
    }
    const ext =
      summary.ext ||
      (entry.key.includes('.') ? entry.key.split('.').pop() : undefined) ||
      getFileType(summary.quality)
    best = {
      rank,
      match: {
        filePath: entry.filePath,
        quality: summary.quality,
        ext,
      },
    }
  }
  return best?.match ?? null
}

const createDbServiceAdapter = (dbService: DBServiceTypes): DownloadDbAdapter => ({
  dlGetOverview: () => dbService.dlGetOverview(),
  dlTotalTrackCount: () => dbService.dlTotalTrackCount(),
  dlGetTrack: (trackKey) => dbService.dlGetTrack(trackKey),
  dlUpsertTrack: (record) => dbService.dlUpsertTrack(record),
  dlMarkSingle: (trackKey, now) => dbService.dlMarkSingle(trackKey, now),
  dlRemoveSingleAndCollectOrphans: (trackKeys) => dbService.dlRemoveSingleAndCollectOrphans(trackKeys),
  dlUpsertCollection: (col, tracks) => dbService.dlUpsertCollection(col, tracks),
  dlGetCollection: (collectionId) => dbService.dlGetCollection(collectionId),
  dlUpdateCollectionMeta: (collectionId, patch) => dbService.dlUpdateCollectionMeta(collectionId, patch),
  dlGetCollectionTracks: (collectionId) => dbService.dlGetCollectionTracks(collectionId),
  dlUpdateCollectionTrackStatus: (collectionId, trackKey, status) =>
    dbService.dlUpdateCollectionTrackStatus(collectionId, trackKey, status),
  dlFindAutoSyncCollectionByUserListId: (userListId) => dbService.dlFindAutoSyncCollectionByUserListId(userListId),
  dlRemoveCollectionAndCollectOrphans: (collectionId) => dbService.dlRemoveCollectionAndCollectOrphans(collectionId),
  dlDetachTrackFromCollectionAndCollectOrphans: (collectionId, trackKey) =>
    dbService.dlDetachTrackFromCollectionAndCollectOrphans(collectionId, trackKey),
  dlUpsertTask: (task) => dbService.dlUpsertTask(task),
  dlUpdateTaskProgress: (taskId, progressBytes, totalBytes) =>
    dbService.dlUpdateTaskProgress(taskId, progressBytes, totalBytes),
  dlUpdateTaskStatus: (taskId, patch) => dbService.dlUpdateTaskStatus(taskId, patch),
  dlDeleteTask: (taskId) => dbService.dlDeleteTask(taskId),
  dlListTasks: () => dbService.dlListTasks(),
  dlResetInterruptedTasks: () => dbService.dlResetInterruptedTasks(),
  saveDownloadedLyric: (id, lyricInfo) => dbService.saveDownloadedLyric(id, lyricInfo),
})

let filePoolInstance: GlobalDownloadFilePool | null = null
let managerInstance: DownloadManager | null = null
let detachSyncHook: (() => void) | null = null
let unsubscribeManagerState: (() => void) | null = null
let moduleReady = false
let readyPromise: Promise<DownloadManager> | null = null
let resolveReady: ((manager: DownloadManager) => void) | null = null
let rejectReady: ((err: unknown) => void) | null = null
const eventListeners = new Set<DownloadEventListener>()

export const onDownloadEvent = (listener: DownloadEventListener): (() => void) => {
  eventListeners.add(listener)
  return () => {
    eventListeners.delete(listener)
  }
}

const resetDownloadModuleState = (rejectWaiters: boolean): void => {
  moduleReady = false
  setDownloadAssetRuntime(null)
  if (unsubscribeManagerState) {
    unsubscribeManagerState()
    unsubscribeManagerState = null
  }
  if (detachSyncHook) {
    detachSyncHook()
    detachSyncHook = null
  }
  if (managerInstance) {
    managerInstance.dispose()
    managerInstance = null
  }
  filePoolInstance = null
  if (rejectWaiters) {
    const reject = rejectReady
    readyPromise = null
    resolveReady = null
    rejectReady = null
    reject?.(new Error('Download module was disposed'))
  }
}

export const disposeDownloadModule = (): void => {
  resetDownloadModuleState(true)
}

export const initDownloadModule = async (options: InitDownloadModuleOptions): Promise<DownloadManager> => {
  const hadResolvedReady = moduleReady
  resetDownloadModuleState(false)
  if (hadResolvedReady) {
    readyPromise = null
    resolveReady = null
    rejectReady = null
  }

  const filePool = new GlobalDownloadFilePool(options.downloadsRootDir, {
    refDb: {
      retain: (kind, fileKey, accountScope, trackKey, sizeBytes) =>
        options.dbService.dlPoolRetain(kind, fileKey, accountScope, trackKey, sizeBytes),
      release: (kind, fileKey, accountScope) =>
        options.dbService.dlPoolRelease(kind, fileKey, accountScope),
      listFileKeysByPrefix: (kind, prefix) =>
        options.dbService.dlPoolListFileKeysByPrefix(kind, prefix),
      listAllRefs: () => options.dbService.dlPoolListAllRefs(),
      getActiveAccounts: () => options.dbService.dlPoolGetActiveAccounts(),
    },
  })
  const manager = new DownloadManager({
    runInScope: (scope, fn) => Promise.resolve(runInAccountScope(scope, fn)),
    db: createDbServiceAdapter(options.dbService),
    filePool,
    resolveAudioStream: options.resolveAudioStream ?? defaultResolveAudioStream,
    resolveCoverUrl: options.resolveCoverUrl ?? defaultResolveCoverUrl,
    fetchCover: options.fetchCover ?? defaultFetchCover,
    fetchLyric: options.fetchLyric ?? defaultFetchLyric,
    findSharedCacheAudio: options.findSharedCacheAudio ?? defaultFindSharedCacheAudio,
    getFreeDiskBytes: options.getFreeDiskBytes,
    maxConcurrent: options.maxConcurrent,
    retryDelayMs: options.retryDelayMs,
    emitThrottleMs: options.emitThrottleMs,
    minFreeDiskBytes: options.minFreeDiskBytes,
    foregroundDeferMaxMs: options.foregroundDeferMaxMs,
  })

  filePoolInstance = filePool
  managerInstance = manager
  unsubscribeManagerState = manager.onDownloadEvent((scope, event) => {
    for (const listener of eventListeners) {
      try {
        listener(scope, event)
      } catch {
        // Isolate faulty event listeners.
      }
    }
  })
  setDownloadAssetRuntime({
    filePool,
    db: options.dbService,
    manager,
    warn: options.warn,
  })
  detachSyncHook = attachPlaylistDownloadSync(manager, options.listEvents ?? musicListEvent, {
    getUserListById: (listId) => options.dbService.getUserListById(listId),
    getAllUserLists: (scope) => runInAccountScope(scope, () => options.dbService.getAllUserLists()),
    onError: options.onSyncError,
  })

  try {
    await manager.init()
  } catch (err) {
    const reject = rejectReady
    readyPromise = null
    resolveReady = null
    rejectReady = null
    resetDownloadModuleState(false)
    reject?.(err)
    throw err
  }
  moduleReady = true
  const resolve = resolveReady
  resolveReady = null
  rejectReady = null
  resolve?.(manager)
  if (eventListeners.size > 0) {
    const scope = getCurrentAccountScope()
    if (isDefaultAccountScope(scope)) {
      try {
        const overview = await manager.getOverview(scope)
        for (const listener of eventListeners) {
          try {
            listener(scope, { type: 'overview_reset', overview })
          } catch {
            // Isolate faulty event listeners.
          }
        }
      } catch {
        // Non-fatal: renderer can still fetch overview over IPC.
      }
    }
  }
  return manager
}

export const getDownloadManager = (): DownloadManager => {
  if (!managerInstance) throw new Error('Download module is not initialized')
  return managerInstance
}

export const waitForDownloadModuleReady = (): Promise<DownloadManager> => {
  if (moduleReady && managerInstance) {
    return Promise.resolve(managerInstance)
  }
  if (!readyPromise) {
    readyPromise = new Promise<DownloadManager>((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
  }
  return readyPromise
}

export const getDownloadFilePool = (): GlobalDownloadFilePool => {
  if (!filePoolInstance) throw new Error('Download module is not initialized')
  return filePoolInstance
}

export { GlobalDownloadFilePool, linkOrCopyAtomic } from './filePool'
export type { AdoptedAssetResult, DownloadAssetKind, GlobalRefIndex, ReusableAudioMatch } from './filePool'
export { DISK_LOW_ERROR_MESSAGE, DownloadManager } from './manager'
export {
  buildDownloadAssetUrl,
  clearDownloadTrackMissing,
  isDownloadTrackMissing,
  markDownloadTrackMissing,
  proxyDownloadAsset,
  resolveDownloadedCoverUrl,
  resolveDownloadedPlaybackUrl,
  serveDownloadAsset,
  setDownloadAssetRuntime,
  tryGetDownloadManager,
} from './playbackAsset'
export type { DownloadAssetResult, DownloadAssetRuntime, DownloadRouteAssetKind } from './playbackAsset'
export {
  DOWNLOAD_QUALITIES,
  buildAudioFileKey,
  buildCoverFileKey,
  buildDownloadTrackKey,
  isSafeAssetFileKey,
  maxQuality,
  qualityFallbackChain,
  qualityRank,
} from './quality'
export { attachPlaylistDownloadSync } from './syncHook'
export type {
  GetAllUserLists,
  GetUserListById,
  PlaylistListEventsLike,
  PlaylistSyncDeps,
  PlaylistSyncManager,
} from './syncHook'
export type {
  DownloadDbAdapter,
  DownloadDependencies,
  DownloadEventListener,
  FetchedCover,
  MaybePromise,
  ResolvedAudioStream,
  SharedCacheAudioMatch,
} from './types'
