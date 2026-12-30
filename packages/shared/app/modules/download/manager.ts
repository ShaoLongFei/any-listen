import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { LIST_IDS } from '@any-listen/common/constants'

import { clearDownloadTrackMissing, isDownloadTrackMissing } from './playbackAsset'
import { buildAudioFileKey, buildCoverFileKey, buildDownloadTrackKey, qualityFallbackChain, qualityRank } from './quality'
import type { DownloadDependencies, DownloadStateListener, FetchedCover, ResolvedAudioStream } from './types'

export const DEFAULT_MAX_CONCURRENT = 5
export const DEFAULT_RETRY_DELAY_MS = 2000
const MAX_RETRY_DELAY_MS = 60_000
const DEFAULT_EMIT_THROTTLE_MS = 250
const DEFAULT_MIN_FREE_DISK_BYTES = 200 * 1024 * 1024
const DEFAULT_FOREGROUND_DEFER_MAX_MS = 5000
export const MAX_AUTO_RETRIES = 3

/**
 * Exponential backoff delay for a 1-indexed retry attempt:
 * `baseDelayMs * 2^(retryAttempt - 1)`, capped at `max(baseDelayMs, 60s)`.
 * With the default 2s base: 2s -> 4s -> 8s.
 */
export const computeRetryDelayMs = (baseDelayMs: number, retryAttempt: number): number => {
  if (baseDelayMs <= 0 || retryAttempt <= 0) return 0
  const shift = Math.min(retryAttempt - 1, 10)
  const scaled = baseDelayMs * (1 << shift)
  return Math.min(scaled, Math.max(baseDelayMs, MAX_RETRY_DELAY_MS))
}

export const DISK_LOW_ERROR_MESSAGE = '存储空间不足，已暂停下载'
const UNAVAILABLE_ERROR_MESSAGE = '暂无可用音源，请稍后重试'
const PLACEHOLDER_ERROR_MESSAGE = '音源返回无效占位音频，请稍后重试或切换音质'
const EMPTY_ERROR_MESSAGE = '下载文件为空，请稍后重试'
const GENERIC_ERROR_MESSAGE = '下载失败，请稍后重试'

type AbortReason = 'pause' | 'cancel' | 'disk_low' | 'dispose'

interface ActiveWorker {
  key: string
  scope: string
  taskId: string
  trackKey: string
  controller: AbortController
  abortReason?: AbortReason
}

const workerKey = (scope: string, taskId: string): string => `${scope}\0${taskId}`

const isForbiddenCollectionId = (id: string): boolean => id === LIST_IDS.DEFAULT || id === LIST_IDS.LAST_PLAYED

const isActiveTaskStatus = (status: AnyListen.DownloadV2.DownloadTaskStatus): boolean =>
  status === 'queued' || status === 'resolving' || status === 'downloading'

const toFriendlyErrorMessage = (err: unknown): string => {
  if (!(err instanceof Error)) return GENERIC_ERROR_MESSAGE
  const msg = err.message || ''
  if (/placeholder/i.test(msg)) return PLACEHOLDER_ERROR_MESSAGE
  if (/empty/i.test(msg)) return EMPTY_ERROR_MESSAGE
  if (/unavailable|暂无可用音源/i.test(msg)) return UNAVAILABLE_ERROR_MESSAGE
  return msg || GENERIC_ERROR_MESSAGE
}

const parseMusicInfo = (trackJson: string, fallback?: AnyListen.DownloadV2.DownloadedTrackRecord | null): AnyListen.Music.MusicInfo | null => {
  try {
    return JSON.parse(trackJson) as AnyListen.Music.MusicInfo
  } catch {
    if (!fallback) return null
    try {
      return JSON.parse(fallback.trackJson) as AnyListen.Music.MusicInfo
    } catch {
      return null
    }
  }
}

const resolveTrackLyricKey = (
  track: AnyListen.Music.MusicInfo | null | undefined,
  fallback: string
): string => (track?.id?.trim() ? track.id.trim() : fallback)

const dedupeTracks = (tracks: AnyListen.Music.MusicInfo[]): Array<{ trackKey: string; track: AnyListen.Music.MusicInfo }> => {
  const seen = new Set<string>()
  const out: Array<{ trackKey: string; track: AnyListen.Music.MusicInfo }> = []
  for (const track of tracks) {
    const trackKey = buildDownloadTrackKey(track)
    if (seen.has(trackKey)) continue
    seen.add(trackKey)
    out.push({ trackKey, track })
  }
  return out
}

const writeTempFileFromStream = async (
  stream: ResolvedAudioStream['stream'],
  partPath: string,
  signal: AbortSignal,
  onProgress: (progressBytes: number) => void
): Promise<number> => {
  const onAbort = () => {
    stream.destroy(new Error('Aborted'))
  }
  if (signal.aborted) {
    onAbort()
    throw new Error('Aborted')
  }
  signal.addEventListener('abort', onAbort, { once: true })

  let handle: fs.FileHandle | null = null
  let bytesWritten = 0
  let completed = false
  try {
    handle = await fs.open(partPath, 'w')
    for await (const rawChunk of stream) {
      if (signal.aborted) throw new Error('Aborted')
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array)
      if (chunk.byteLength === 0) continue
      await handle.write(chunk)
      bytesWritten += chunk.byteLength
      onProgress(bytesWritten)
    }
    completed = true
    return bytesWritten
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (!completed && !stream.destroyed) {
      stream.destroy()
    }
    if (handle) {
      await handle.close().catch(() => {})
    }
  }
}

export class DownloadManager {
  private readonly deps: DownloadDependencies
  private readonly maxConcurrent: number
  private readonly retryDelayMs: number
  private readonly emitThrottleMs: number
  private readonly minFreeDiskBytes: number
  private readonly foregroundDeferMaxMs: number
  private readonly getFreeDiskBytesFn: () => Promise<number>

  private readonly activeWorkers = new Map<string, ActiveWorker>()
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly emitTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly listeners = new Set<DownloadStateListener>()
  private readonly scopeMutationLocks = new Map<string, Promise<void>>()

  private rrCursor = 0
  private pumping = false
  private pumpPending = false
  private pumpWaiters: Array<() => void> = []
  private disposed = false

  private foregroundPlaybackActive = false
  private foregroundYieldStartedAt = 0
  private foregroundTimer: ReturnType<typeof setTimeout> | null = null

  constructor(deps: DownloadDependencies) {
    this.deps = deps
    this.maxConcurrent = Math.max(1, deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
    this.retryDelayMs = Math.max(0, deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS)
    this.emitThrottleMs = Math.max(0, deps.emitThrottleMs ?? DEFAULT_EMIT_THROTTLE_MS)
    this.minFreeDiskBytes = Math.max(0, deps.minFreeDiskBytes ?? DEFAULT_MIN_FREE_DISK_BYTES)
    this.foregroundDeferMaxMs = Math.max(0, deps.foregroundDeferMaxMs ?? DEFAULT_FOREGROUND_DEFER_MAX_MS)
    this.getFreeDiskBytesFn = deps.getFreeDiskBytes ?? (() => deps.filePool.getFreeDiskBytes())
  }

  private runInScope<T>(scope: string, fn: () => Promise<T> | T): Promise<T> {
    return this.deps.runInScope(scope, fn)
  }

  // Serializes DB read-modify-write mutations per scope without blocking pumpOnce claims,
  // pure reads, abort signals, or external I/O.
  private withScopeMutationLock<T>(scope: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.scopeMutationLocks.get(scope) ?? Promise.resolve()
    const next = prev.then(() => this.runInScope(scope, fn))
    const tail = next.then(
      () => {},
      () => {}
    )
    this.scopeMutationLocks.set(scope, tail)
    void tail.finally(() => {
      if (this.scopeMutationLocks.get(scope) === tail) {
        this.scopeMutationLocks.delete(scope)
      }
    })
    return next
  }

  async init(): Promise<void> {
    this.disposed = false
    await this.deps.filePool.init()
    const scopes = this.deps.filePool.getActiveAccounts()
    for (const scope of scopes) {
      await this.runInScope(scope, async () => {
        await this.deps.db.dlResetInterruptedTasks()
        const tasks = await this.deps.db.dlListTasks()
        for (const task of tasks) {
          if (task.status !== 'queued') continue
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'queued')
          }
        }
      })
      await this.syncAccountActiveFlag(scope)
    }
    await this.deps.filePool.cleanupOrphanPartFiles()
    await this.pump()
  }

  dispose(): void {
    this.disposed = true
    if (this.foregroundTimer) {
      clearTimeout(this.foregroundTimer)
      this.foregroundTimer = null
    }
    for (const timer of this.retryTimers.values()) clearTimeout(timer)
    this.retryTimers.clear()
    for (const timer of this.emitTimers.values()) clearTimeout(timer)
    this.emitTimers.clear()
    for (const worker of this.activeWorkers.values()) {
      worker.abortReason = 'dispose'
      worker.controller.abort()
    }
    this.listeners.clear()
    this.resolvePumpWaiters()
  }

  onStateChanged(listener: DownloadStateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  notifyForegroundPlaybackActive(active: boolean): void {
    if (this.disposed) return
    if (active) {
      if (!this.foregroundPlaybackActive) {
        this.foregroundPlaybackActive = true
        this.foregroundYieldStartedAt = Date.now()
        this.scheduleForegroundTimer(this.foregroundDeferMaxMs)
      }
      return
    }
    this.foregroundPlaybackActive = false
    this.foregroundYieldStartedAt = 0
    if (this.foregroundTimer) {
      clearTimeout(this.foregroundTimer)
      this.foregroundTimer = null
    }
    void this.pump()
  }

  async getOverview(scope: string): Promise<AnyListen.DownloadV2.DownloadOverview> {
    const overview = await this.runInScope(scope, () => this.deps.db.dlGetOverview())
    return {
      ...overview,
      singles: overview.singles.map((track) =>
        isDownloadTrackMissing(scope, track.trackKey) ? { ...track, fileMissing: true } : track
      ),
    }
  }

  async getCollection(
    scope: string,
    collectionId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null> {
    return this.runInScope(scope, () => this.deps.db.dlGetCollection(collectionId))
  }

  async findAutoSyncCollectionByUserListId(
    scope: string,
    userListId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null> {
    return this.runInScope(scope, () => this.deps.db.dlFindAutoSyncCollectionByUserListId(userListId))
  }

  async syncUserPlaylistMeta(
    scope: string,
    collectionId: string,
    patch: {
      name?: string
      preferredQuality?: AnyListen.DownloadV2.DownloadQuality
      autoSync?: boolean
      totalCount?: number
      coverFileKey?: string | null
      coverUrl?: string | null
    }
  ): Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null> {
    const updated = await this.withScopeMutationLock(scope, () =>
      this.deps.db.dlUpdateCollectionMeta(collectionId, patch)
    )
    if (updated) {
      await this.emitImmediate(scope)
    }
    return updated
  }

  async getCollectionTracks(
    scope: string,
    collectionId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionTrackRecord[]> {
    const tracks = await this.runInScope(scope, () => this.deps.db.dlGetCollectionTracks(collectionId))
    return tracks.map((ct) =>
      ct.track && isDownloadTrackMissing(scope, ct.trackKey)
        ? { ...ct, track: { ...ct.track, fileMissing: true } }
        : ct
    )
  }

  async enqueueTracks(scope: string, req: AnyListen.DownloadV2.EnqueueTracksRequest): Promise<void> {
    const asSingle = req.asSingle !== false
    const items = dedupeTracks(req.tracks)
    if (items.length === 0) return

    let enqueuedAny = false
    for (const { trackKey, track } of items) {
      const reused = await this.trySatisfyWithoutNetwork(scope, trackKey, track, req.quality, { asSingle })
      if (reused) continue
      await this.upsertQueuedTask(scope, trackKey, track, req.quality, asSingle, [])
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (enqueuedAny) {
      await this.pump()
    }
  }

  async enqueueCollection(scope: string, req: AnyListen.DownloadV2.EnqueueCollectionRequest): Promise<void> {
    const { collection, quality } = req
    if (isForbiddenCollectionId(collection.sourceListId) || isForbiddenCollectionId(collection.collectionId)) {
      throw new Error(`Collection "${collection.sourceListId}" cannot be downloaded`)
    }

    const items = dedupeTracks(req.tracks)
    const now = Date.now()
    const targetItems = await this.withScopeMutationLock(scope, async () => {
      const existingCol = await this.deps.db.dlGetCollection(collection.collectionId)
      if (req.merge && existingCol) {
        const existingTracks = await this.deps.db.dlGetCollectionTracks(collection.collectionId)
        const existingKeys = new Set(existingTracks.map((t) => t.trackKey))
        const newItems = items.filter(({ trackKey }) => !existingKeys.has(trackKey))
        if (newItems.length === 0) return []
        const nextPos = existingTracks.reduce((max, t) => Math.max(max, t.position), -1) + 1
        const colRecord: AnyListen.DownloadV2.DownloadCollectionRecord = {
          ...existingCol,
          name: collection.name || existingCol.name,
          author: collection.author ?? existingCol.author ?? null,
          description: collection.description ?? existingCol.description ?? null,
          coverUrl: collection.coverUrl ?? existingCol.coverUrl ?? null,
          preferredQuality: quality,
          autoSync: req.autoSync ?? existingCol.autoSync,
          totalCount: existingTracks.length + newItems.length,
          updatedAt: now,
        }
        const trackRecords: AnyListen.DownloadV2.DownloadCollectionTrackRecord[] = newItems.map(
          ({ trackKey, track }, index) => ({
            collectionId: collection.collectionId,
            trackKey,
            position: nextPos + index,
            trackJson: JSON.stringify(track),
            status: 'queued',
            addedAt: now,
          })
        )
        await this.deps.db.dlUpsertCollection(colRecord, trackRecords)
        return newItems
      }

      const colRecord: AnyListen.DownloadV2.DownloadCollectionRecord = {
        collectionId: collection.collectionId,
        kind: collection.kind,
        sourceListId: collection.sourceListId,
        sourcePlatform: collection.sourcePlatform ?? null,
        name: collection.name,
        author: collection.author ?? null,
        description: collection.description ?? null,
        coverFileKey: existingCol?.coverFileKey ?? null,
        coverUrl: collection.coverUrl ?? existingCol?.coverUrl ?? null,
        preferredQuality: quality,
        autoSync: req.autoSync ?? existingCol?.autoSync ?? false,
        totalCount: items.length,
        createdAt: existingCol?.createdAt ?? now,
        updatedAt: now,
      }
      const trackRecords: AnyListen.DownloadV2.DownloadCollectionTrackRecord[] = items.map(({ trackKey, track }, index) => ({
        collectionId: collection.collectionId,
        trackKey,
        position: index,
        trackJson: JSON.stringify(track),
        status: 'queued',
        addedAt: now,
      }))
      await this.deps.db.dlUpsertCollection(colRecord, trackRecords)
      const actualCount = (await this.deps.db.dlGetCollectionTracks(collection.collectionId)).length
      if (actualCount !== colRecord.totalCount) {
        await this.deps.db.dlUpdateCollectionMeta(collection.collectionId, { totalCount: actualCount })
      }
      return items
    })

    if (req.merge && targetItems.length === 0) return

    let enqueuedAny = false
    for (const { trackKey, track } of targetItems) {
      const reused = await this.trySatisfyWithoutNetwork(scope, trackKey, track, quality, {
        asSingle: false,
        collectionId: collection.collectionId,
      })
      if (reused) continue
      await this.upsertQueuedTask(scope, trackKey, track, quality, false, [collection.collectionId])
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (enqueuedAny) {
      await this.pump()
    }
  }

  async upgradeCollectionQuality(
    scope: string,
    collectionId: string,
    newQuality: AnyListen.DownloadV2.DownloadQuality
  ): Promise<void> {
    const colTracks = await this.withScopeMutationLock(scope, async () => {
      const col = await this.deps.db.dlGetCollection(collectionId)
      if (!col) return null
      await this.deps.db.dlUpdateCollectionMeta(collectionId, { preferredQuality: newQuality })
      return this.deps.db.dlGetCollectionTracks(collectionId)
    })
    if (!colTracks) return

    let enqueuedAny = false
    for (const ct of colTracks) {
      const track = parseMusicInfo(ct.trackJson, ct.track)
      if (!track) continue
      const existing = ct.track ?? (await this.runInScope(scope, () => this.deps.db.dlGetTrack(ct.trackKey)))
      const hasValidFile = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
      if (existing && hasValidFile && qualityRank(existing.actualQuality) >= qualityRank(newQuality)) {
        if (ct.status !== 'completed') {
          await this.withScopeMutationLock(scope, async () => {
            await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'completed')
          })
        }
        continue
      }

      const reused = await this.trySatisfyWithoutNetwork(scope, ct.trackKey, track, newQuality, {
        asSingle: false,
        collectionId,
      })
      if (reused) continue

      await this.withScopeMutationLock(scope, async () => {
        await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'queued')
      })
      await this.upsertQueuedTask(scope, ct.trackKey, track, newQuality, false, [collectionId])
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (enqueuedAny) {
      await this.pump()
    }
  }

  async retryCollectionFailed(scope: string, collectionId: string): Promise<void> {
    const payload = await this.withScopeMutationLock(scope, async () => {
      const col = await this.deps.db.dlGetCollection(collectionId)
      if (!col) return null
      const failedTracks = (await this.deps.db.dlGetCollectionTracks(collectionId)).filter((ct) => ct.status === 'failed')
      return { col, failedTracks }
    })
    if (!payload || payload.failedTracks.length === 0) return

    let enqueuedAny = false
    for (const ct of payload.failedTracks) {
      const track = parseMusicInfo(ct.trackJson, ct.track)
      if (!track) continue
      const reused = await this.trySatisfyWithoutNetwork(scope, ct.trackKey, track, payload.col.preferredQuality, {
        asSingle: false,
        collectionId,
      })
      if (reused) continue

      const task = await this.upsertQueuedTask(scope, ct.trackKey, track, payload.col.preferredQuality, false, [
        collectionId,
      ])
      await this.withScopeMutationLock(scope, async () => {
        await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'queued')
        if (task.status === 'paused' || task.status === 'waiting_wifi' || task.status === 'failed') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null, retryCount: 0 })
        }
      })
      this.clearRetryTimer(scope, task.taskId)
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (enqueuedAny) {
      await this.pump()
    }
  }

  async pauseTask(scope: string, taskId: string | 'all'): Promise<void> {
    if (taskId === 'all') {
      const initialTasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())
      for (const task of initialTasks) {
        this.clearRetryTimer(scope, task.taskId)
        this.abortWorker(scope, task.taskId, 'pause')
      }
    } else {
      this.clearRetryTimer(scope, taskId)
      this.abortWorker(scope, taskId, 'pause')
    }

    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (isActiveTaskStatus(task.status) || task.status === 'waiting_wifi') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'paused' })
          const existing = await this.deps.db.dlGetTrack(task.trackKey)
          const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'queued')
          }
        }
      }
    })

    await this.syncAccountActiveFlag(scope)
    await this.emitImmediate(scope)
  }

  async resumeTask(scope: string, taskId: string | 'all'): Promise<void> {
    let resumedAny = false
    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (task.status === 'paused' || task.status === 'waiting_wifi') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null })
          resumedAny = true
        }
      }
    })

    if (resumedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (resumedAny) {
      await this.pump()
    }
  }

  async retryTask(scope: string, taskId: string | 'all'): Promise<void> {
    const retriedIds: string[] = []
    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (task.status === 'failed') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null, retryCount: 0 })
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'queued')
          }
          retriedIds.push(task.taskId)
        }
      }
    })

    for (const id of retriedIds) this.clearRetryTimer(scope, id)
    if (retriedIds.length > 0) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitImmediate(scope)
    if (retriedIds.length > 0) {
      await this.pump()
    }
  }

  async cancelTask(scope: string, taskId: string | 'all'): Promise<void> {
    if (taskId === 'all') {
      const initialTasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())
      for (const task of initialTasks) {
        this.clearRetryTimer(scope, task.taskId)
        this.abortWorker(scope, task.taskId, 'cancel')
      }
    } else {
      this.clearRetryTimer(scope, taskId)
      this.abortWorker(scope, taskId, 'cancel')
    }

    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        const existing = await this.deps.db.dlGetTrack(task.trackKey)
        const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
        for (const colId of task.targetCollections) {
          await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'failed')
        }
        await this.deps.db.dlDeleteTask(task.taskId)
      }
    })

    await this.syncAccountActiveFlag(scope)
    await this.emitImmediate(scope)
    void this.pump()
  }

  async removeSingleTracks(scope: string, trackKeys: string[]): Promise<void> {
    if (trackKeys.length === 0) return
    const { orphans, survivingTaskTrackKeys } = await this.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlRemoveSingleAndCollectOrphans(trackKeys)
      const surviving = new Set((await this.deps.db.dlListTasks()).map((t) => t.trackKey))
      return { orphans: removed, survivingTaskTrackKeys: surviving }
    })

    for (const trackKey of trackKeys) {
      if (!survivingTaskTrackKeys.has(trackKey)) {
        this.abortWorkersForTrack(scope, trackKey, 'cancel')
      }
    }

    await this.releaseOrphanAssets(scope, orphans)
    await this.syncAccountActiveFlag(scope)
    await this.emitImmediate(scope)
  }

  async removeCollection(scope: string, collectionId: string): Promise<void> {
    const { orphans, survivingTaskTrackKeys } = await this.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlRemoveCollectionAndCollectOrphans(collectionId)
      const surviving = new Set((await this.deps.db.dlListTasks()).map((t) => t.trackKey))
      return { orphans: removed, survivingTaskTrackKeys: surviving }
    })

    for (const worker of this.activeWorkers.values()) {
      if (worker.scope === scope && !survivingTaskTrackKeys.has(worker.trackKey)) {
        this.clearRetryTimer(scope, worker.taskId)
        worker.abortReason = 'cancel'
        worker.controller.abort()
      }
    }

    await this.releaseOrphanAssets(scope, orphans)
    await this.syncAccountActiveFlag(scope)
    await this.emitImmediate(scope)
  }

  async detachTrackFromCollection(scope: string, collectionId: string, trackKey: string): Promise<void> {
    const { orphans, taskStillExists } = await this.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlDetachTrackFromCollectionAndCollectOrphans(collectionId, trackKey)
      const exists = (await this.deps.db.dlListTasks()).some((t) => t.trackKey === trackKey)
      return { orphans: removed, taskStillExists: exists }
    })

    if (!taskStillExists) {
      this.abortWorkersForTrack(scope, trackKey, 'cancel')
    }

    await this.releaseOrphanAssets(scope, orphans)
    await this.syncAccountActiveFlag(scope)
    await this.emitImmediate(scope)
  }

  private async trySatisfyWithoutNetwork(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo,
    requestedQuality: AnyListen.DownloadV2.DownloadQuality,
    target: { asSingle: boolean; collectionId?: string }
  ): Promise<boolean> {
    const requestedRank = qualityRank(requestedQuality)
    const existing = await this.runInScope(scope, () => this.deps.db.dlGetTrack(trackKey))
    if (
      existing &&
      qualityRank(existing.actualQuality) >= requestedRank &&
      (await this.deps.filePool.hasFile('audio', existing.audioFileKey))
    ) {
      clearDownloadTrackMissing(scope, trackKey)
      await this.withScopeMutationLock(scope, async () => {
        if (target.asSingle) {
          await this.deps.db.dlMarkSingle(trackKey)
        }
        if (target.collectionId) {
          await this.deps.db.dlUpdateCollectionTrackStatus(target.collectionId, trackKey, 'completed')
        }
        await this.cleanupSatisfiedTaskInScope(trackKey, existing.actualQuality)
      })
      return true
    }

    const reusable = await this.deps.filePool.findReusableAudio(trackKey, requestedQuality)
    if (reusable) {
      await this.deps.filePool.retain('audio', reusable.fileKey, scope)
      const replacedAudioKey = await this.adoptExistingMatchInScope(scope, trackKey, track, requestedQuality, {
        audioFileKey: reusable.fileKey,
        actualQuality: reusable.quality,
        audioExt: reusable.ext,
        audioSizeBytes: reusable.sizeBytes,
        target,
        existingSnapshot: existing,
      })
      if (replacedAudioKey) {
        await this.deps.filePool.release('audio', replacedAudioKey, scope)
      }
      await this.backfillCoverAndLyric(scope, trackKey, track)
      return true
    }

    if (this.deps.findSharedCacheAudio) {
      const cached = await this.deps.findSharedCacheAudio(track, requestedQuality)
      if (cached && qualityRank(cached.quality) >= requestedRank) {
        const targetFileKey = buildAudioFileKey(trackKey, cached.quality, cached.ext)
        try {
          const promoted = await this.deps.filePool.promoteFromSharedCache(cached.filePath, targetFileKey, scope)
          const replacedAudioKey = await this.adoptExistingMatchInScope(scope, trackKey, track, requestedQuality, {
            audioFileKey: promoted.fileKey,
            actualQuality: cached.quality,
            audioExt: cached.ext,
            audioSizeBytes: promoted.sizeBytes,
            target,
            existingSnapshot: existing,
          })
          if (replacedAudioKey) {
            await this.deps.filePool.release('audio', replacedAudioKey, scope)
          }
          await this.backfillCoverAndLyric(scope, trackKey, track)
          return true
        } catch {
          // Invalid or placeholder shared cache file: fall back to normal download.
        }
      }
    }

    return false
  }

  private async backfillCoverAndLyric(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo
  ): Promise<void> {
    if (this.disposed) return
    const existing = await this.runInScope(scope, () => this.deps.db.dlGetTrack(trackKey))
    if (!existing || this.disposed) return

    let adoptedCoverKey: string | null = null
    let coverUrl = track.meta.picUrl?.trim() || existing.coverUrl?.trim() || null
    const existingHasCover = existing.coverFileKey
      ? await this.deps.filePool.hasFile('covers', existing.coverFileKey)
      : false
    if (!coverUrl && !existingHasCover && this.deps.resolveCoverUrl && !this.disposed) {
      try {
        const resolved = await this.deps.resolveCoverUrl(track, new AbortController().signal)
        if (resolved && resolved.trim()) coverUrl = resolved.trim()
      } catch {
        // Best-effort only
      }
    }
    if (coverUrl && this.deps.fetchCover && !existingHasCover && !this.disposed) {
      let coverPart: string | null = null
      try {
        const fetched = await this.deps.fetchCover(coverUrl, new AbortController().signal)
        if (fetched && fetched.bytes.byteLength > 0 && !this.disposed) {
          coverPart = path.join(this.deps.filePool.rootDir, `${randomUUID()}.part`)
          await fs.writeFile(coverPart, fetched.bytes)
          const coverKey = buildCoverFileKey(coverUrl, fetched.ext)
          const adoptedCover = await this.deps.filePool.adoptFromTemp('covers', coverPart, coverKey, scope)
          coverPart = null
          adoptedCoverKey = adoptedCover.fileKey
        }
      } catch {
        if (coverPart) await fs.unlink(coverPart).catch(() => {})
      }
    }

    let fetchedLyric: AnyListen.Music.LyricInfo | null = null
    if (this.deps.fetchLyric && !existing.hasLyric && !this.disposed) {
      try {
        const lyric = await this.deps.fetchLyric(track)
        if (lyric && lyric.lyric.trim().length > 0) fetchedLyric = lyric
      } catch {
        // Best-effort only
      }
    }

    if (!adoptedCoverKey && !fetchedLyric) return

    const releaseCovers: string[] = []
    await this.withScopeMutationLock(scope, async () => {
      const current = await this.deps.db.dlGetTrack(trackKey)
      if (!current || this.disposed) {
        if (adoptedCoverKey) releaseCovers.push(adoptedCoverKey)
        return
      }
      if (fetchedLyric && !current.hasLyric) {
        await this.deps.db.saveDownloadedLyric(resolveTrackLyricKey(track, trackKey), fetchedLyric)
      }
      const nextCoverKey = adoptedCoverKey ?? current.coverFileKey ?? null
      const replaced = await this.deps.db.dlUpsertTrack({
        ...current,
        coverFileKey: nextCoverKey,
        coverUrl: coverUrl ?? current.coverUrl ?? null,
        hasLyric: Boolean(fetchedLyric) || current.hasLyric,
        updatedAt: Date.now(),
      })
      if (replaced.coverFileKey && replaced.coverFileKey !== nextCoverKey) {
        releaseCovers.push(replaced.coverFileKey)
      }
    })

    for (const key of releaseCovers) {
      await this.deps.filePool.release('covers', key, scope).catch(() => {})
    }
  }

  private async adoptExistingMatchInScope(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo,
    requestedQuality: AnyListen.DownloadV2.DownloadQuality,
    opts: {
      audioFileKey: string
      actualQuality: AnyListen.DownloadV2.DownloadQuality
      audioExt: string
      audioSizeBytes: number
      target: { asSingle: boolean; collectionId?: string }
      existingSnapshot: AnyListen.DownloadV2.DownloadedTrackRecord | null
    }
  ): Promise<string | null> {
    const existingHasFile =
      opts.existingSnapshot != null
        ? await this.deps.filePool.hasFile('audio', opts.existingSnapshot.audioFileKey)
        : false

    return this.withScopeMutationLock(scope, async () => {
      const latestExisting = await this.deps.db.dlGetTrack(trackKey)
      const latestHasValidFile =
        latestExisting != null &&
        (latestExisting.audioFileKey !== opts.existingSnapshot?.audioFileKey || existingHasFile)
      if (
        latestExisting &&
        latestHasValidFile &&
        qualityRank(latestExisting.actualQuality) >= qualityRank(opts.actualQuality)
      ) {
        if (opts.target.asSingle) await this.deps.db.dlMarkSingle(trackKey)
        if (opts.target.collectionId) {
          await this.deps.db.dlUpdateCollectionTrackStatus(opts.target.collectionId, trackKey, 'completed')
        }
        await this.cleanupSatisfiedTaskInScope(trackKey, latestExisting.actualQuality)
        return opts.audioFileKey !== latestExisting.audioFileKey ? opts.audioFileKey : null
      }

      const now = Date.now()
      const replaced = await this.deps.db.dlUpsertTrack({
        trackKey,
        musicId: resolveTrackLyricKey(track, trackKey),
        source: track.meta.source,
        name: track.name,
        singer: track.singer,
        albumName: track.meta.albumName ?? null,
        interval: track.interval ?? null,
        trackJson: JSON.stringify(track),
        isSingle: opts.target.asSingle,
        requestedQuality,
        actualQuality: opts.actualQuality,
        audioFileKey: opts.audioFileKey,
        audioExt: opts.audioExt,
        audioSizeBytes: opts.audioSizeBytes,
        coverFileKey: latestExisting?.coverFileKey ?? null,
        coverUrl: track.meta.picUrl ?? latestExisting?.coverUrl ?? null,
        hasLyric: latestExisting?.hasLyric ?? false,
        singleAddedAt: opts.target.asSingle ? now : null,
        downloadedAt: now,
        updatedAt: now,
      })
      if (opts.target.collectionId) {
        await this.deps.db.dlUpdateCollectionTrackStatus(opts.target.collectionId, trackKey, 'completed')
      }
      await this.cleanupSatisfiedTaskInScope(trackKey, opts.actualQuality)
      clearDownloadTrackMissing(scope, trackKey)
      return replaced.audioFileKey && replaced.audioFileKey !== opts.audioFileKey ? replaced.audioFileKey : null
    })
  }

  private async cleanupSatisfiedTaskInScope(
    trackKey: string,
    actualQuality: AnyListen.DownloadV2.DownloadQuality
  ): Promise<void> {
    const task = (await this.deps.db.dlListTasks()).find((t) => t.trackKey === trackKey)
    if (!task) return
    if (task.status === 'resolving' || task.status === 'downloading') return
    if (qualityRank(task.requestedQuality) <= qualityRank(actualQuality)) {
      if (task.targetSingle) await this.deps.db.dlMarkSingle(trackKey)
      for (const colId of task.targetCollections) {
        await this.deps.db.dlUpdateCollectionTrackStatus(colId, trackKey, 'completed')
      }
      await this.deps.db.dlDeleteTask(task.taskId)
    }
  }

  private async upsertQueuedTask(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo,
    quality: AnyListen.DownloadV2.DownloadQuality,
    targetSingle: boolean,
    targetCollections: string[]
  ): Promise<AnyListen.DownloadV2.DownloadTaskRecord> {
    const now = Date.now()
    return this.withScopeMutationLock(scope, () =>
      this.deps.db.dlUpsertTask({
        taskId: randomUUID(),
        trackKey,
        musicId: resolveTrackLyricKey(track, trackKey),
        source: track.meta.source,
        name: track.name,
        singer: track.singer,
        trackJson: JSON.stringify(track),
        requestedQuality: quality,
        targetSingle,
        targetCollections,
        status: 'queued',
        progressBytes: 0,
        totalBytes: 0,
        errorMessage: null,
        retryCount: 0,
        allowCellular: true,
        createdAt: now,
        updatedAt: now,
      })
    )
  }

  private scheduleForegroundTimer(delayMs: number): void {
    if (this.foregroundTimer) clearTimeout(this.foregroundTimer)
    this.foregroundTimer = setTimeout(() => {
      this.foregroundTimer = null
      void this.pump()
    }, delayMs)
    this.foregroundTimer.unref?.()
  }

  private resolvePumpWaiters(): void {
    const waiters = this.pumpWaiters
    this.pumpWaiters = []
    for (const resolve of waiters) resolve()
  }

  private pump(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const done = new Promise<void>((resolve) => {
      this.pumpWaiters.push(resolve)
    })
    if (this.pumping) {
      this.pumpPending = true
      return done
    }
    this.pumping = true
    void (async () => {
      try {
        do {
          this.pumpPending = false
          await this.pumpOnce()
        } while (this.pumpPending && !this.disposed)
      } finally {
        this.pumping = false
        this.resolvePumpWaiters()
      }
    })()
    return done
  }

  private async pumpOnce(): Promise<void> {
    if (this.disposed) return
    if (this.activeWorkers.size >= this.maxConcurrent) return

    if (this.foregroundPlaybackActive) {
      const elapsed = Date.now() - this.foregroundYieldStartedAt
      if (elapsed < this.foregroundDeferMaxMs) {
        if (!this.foregroundTimer) {
          this.scheduleForegroundTimer(this.foregroundDeferMaxMs - elapsed)
        }
        return
      }
    }

    const scopes = this.deps.filePool.getActiveAccounts()
    if (scopes.length === 0) return

    if (await this.isDiskSpaceLow()) {
      await this.pauseAllForLowDisk(scopes)
      return
    }

    while (!this.disposed && this.activeWorkers.size < this.maxConcurrent) {
      const activeScopes = this.deps.filePool.getActiveAccounts()
      if (activeScopes.length === 0) break

      let dispatched = false
      const startIndex = this.rrCursor % activeScopes.length
      for (let offset = 0; offset < activeScopes.length; offset++) {
        const idx = (startIndex + offset) % activeScopes.length
        const scope = activeScopes[idx]
        const tasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())

        const nextTask = tasks.find(
          (t) =>
            t.status === 'queued' &&
            !this.activeWorkers.has(workerKey(scope, t.taskId)) &&
            !this.retryTimers.has(workerKey(scope, t.taskId))
        )

        if (!nextTask) {
          const hasAnyActiveOrQueued = tasks.some(
            (t) => isActiveTaskStatus(t.status) || this.activeWorkers.has(workerKey(scope, t.taskId))
          )
          if (!hasAnyActiveOrQueued) {
            await this.deps.filePool.setAccountHasPendingTasks(scope, false)
          }
          continue
        }

        const key = workerKey(scope, nextTask.taskId)
        const worker: ActiveWorker = {
          key,
          scope,
          taskId: nextTask.taskId,
          trackKey: nextTask.trackKey,
          controller: new AbortController(),
        }
        this.activeWorkers.set(key, worker)
        this.rrCursor = (idx + 1) % activeScopes.length

        let claimedTask: AnyListen.DownloadV2.DownloadTaskRecord | null = null
        try {
          claimedTask = await this.runInScope(scope, async () => {
            const latestTask = (await this.deps.db.dlListTasks()).find((t) => t.taskId === nextTask.taskId)
            if (this.disposed || worker.controller.signal.aborted || !latestTask || latestTask.status !== 'queued') {
              return null
            }
            await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, { status: 'resolving', errorMessage: null })
            for (const colId of latestTask.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, latestTask.trackKey, 'downloading')
            }
            return latestTask
          })
        } catch (err) {
          this.activeWorkers.delete(worker.key)
          throw err
        }
        if (!claimedTask) {
          this.activeWorkers.delete(worker.key)
          if (this.disposed) return
          continue
        }
        await this.emitImmediate(scope)
        void this.runWorker(worker, claimedTask)
        dispatched = true
        break
      }

      if (!dispatched) break
    }
  }

  private async isDiskSpaceLow(): Promise<boolean> {
    try {
      const freeBytes = await this.getFreeDiskBytesFn()
      return Number.isFinite(freeBytes) && freeBytes < this.minFreeDiskBytes
    } catch {
      return false
    }
  }

  private async pauseAllForLowDisk(scopes: string[]): Promise<void> {
    const scopeSet = new Set(scopes)
    for (const worker of this.activeWorkers.values()) {
      scopeSet.add(worker.scope)
      worker.abortReason = 'disk_low'
      worker.controller.abort()
    }
    for (const timer of this.retryTimers.values()) clearTimeout(timer)
    this.retryTimers.clear()

    for (const scope of scopeSet) {
      await this.withScopeMutationLock(scope, async () => {
        const tasks = await this.deps.db.dlListTasks()
        for (const task of tasks) {
          if (isActiveTaskStatus(task.status)) {
            await this.deps.db.dlUpdateTaskStatus(task.taskId, {
              status: 'paused',
              errorMessage: DISK_LOW_ERROR_MESSAGE,
            })
            const existing = await this.deps.db.dlGetTrack(task.trackKey)
            const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
            for (const colId of task.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'queued')
            }
          }
        }
      })
      await this.syncAccountActiveFlag(scope)
      await this.emitImmediate(scope)
    }
  }

  private async runWorker(worker: ActiveWorker, task: AnyListen.DownloadV2.DownloadTaskRecord): Promise<void> {
    const { scope, controller } = worker
    let adoptedAudioKey: string | null = null
    let adoptedCoverKey: string | null = null
    let committed = false
    let partPath: string | null = null

    try {
      const existingSnapshot = await this.runInScope(scope, () => this.deps.db.dlGetTrack(task.trackKey))
      const existingHasFile = existingSnapshot
        ? await this.deps.filePool.hasFile('audio', existingSnapshot.audioFileKey)
        : false
      const existingValid = existingSnapshot != null && existingHasFile
      const existingRank = existingValid ? qualityRank(existingSnapshot.actualQuality) : 0

      const track = parseMusicInfo(task.trackJson, existingSnapshot)
      if (!track) {
        throw new Error(GENERIC_ERROR_MESSAGE)
      }

      if (controller.signal.aborted) return

      const candidates = qualityFallbackChain(task.requestedQuality)
      let downloaded: {
        audioFileKey: string
        actualQuality: AnyListen.DownloadV2.DownloadQuality
        audioExt: string
        audioSizeBytes: number
      } | null = null
      let sameQualityFallback = false
      let lastError: unknown = null

      for (const candidateQuality of candidates) {
        if (controller.signal.aborted) return
        if (existingValid && qualityRank(candidateQuality) <= existingRank) {
          break
        }

        let resolved: ResolvedAudioStream | null = null
        try {
          resolved = await this.deps.resolveAudioStream(track, candidateQuality, controller.signal)
        } catch (err) {
          if (controller.signal.aborted) return
          lastError = err
          continue
        }

        if (!resolved) continue
        if (controller.signal.aborted) {
          resolved.stream.destroy()
          return
        }

        const resolvedRank = qualityRank(resolved.actualQuality)
        if (existingValid && resolvedRank <= existingRank) {
          resolved.stream.destroy()
          sameQualityFallback = true
          break
        }

        const totalBytes = resolved.totalBytes ?? 0
        await this.runInScope(scope, () =>
          this.deps.db.dlUpdateTaskStatus(task.taskId, {
            status: 'downloading',
            progressBytes: 0,
            totalBytes,
          })
        )
        await this.emitImmediate(scope)

        partPath = path.join(this.deps.filePool.rootDir, `${randomUUID()}.part`)
        let lastProgressEmit = 0
        let lastBytes = 0
        try {
          lastBytes = await writeTempFileFromStream(resolved.stream, partPath, controller.signal, (bytes) => {
            const now = Date.now()
            if (now - lastProgressEmit >= this.emitThrottleMs) {
              lastProgressEmit = now
              void this.runInScope(scope, () =>
                this.deps.db.dlUpdateTaskProgress(task.taskId, bytes, totalBytes)
              ).catch(() => {})
              this.emitThrottled(scope)
            }
          })
          if (controller.signal.aborted) return
          const targetFileKey = buildAudioFileKey(task.trackKey, resolved.actualQuality, resolved.ext)
          const adopted = await this.deps.filePool.adoptFromTemp('audio', partPath, targetFileKey, scope)
          partPath = null
          adoptedAudioKey = adopted.fileKey
          downloaded = {
            audioFileKey: adopted.fileKey,
            actualQuality: resolved.actualQuality,
            audioExt: resolved.ext,
            audioSizeBytes: adopted.sizeBytes,
          }
          await this.runInScope(scope, () =>
            this.deps.db.dlUpdateTaskProgress(task.taskId, lastBytes, totalBytes || adopted.sizeBytes)
          )
          break
        } catch (err) {
          if (partPath) {
            await fs.unlink(partPath).catch(() => {})
            partPath = null
          }
          if (controller.signal.aborted) return
          lastError = err
        }
      }

      if (controller.signal.aborted) return

      // Handle same-quality fallback or higher qualities cleanly unavailable while existing file is valid.
      if (!downloaded && existingValid && (sameQualityFallback || lastError === null)) {
        await this.finishWithoutOverwrite(scope, task, worker.key)
        committed = true
        return
      }

      if (!downloaded) {
        throw lastError ?? new Error(UNAVAILABLE_ERROR_MESSAGE)
      }

      // Best-effort cover download (resolving picUrl via catalog when missing)
      let coverUrl = track.meta.picUrl?.trim() || existingSnapshot?.coverUrl?.trim() || null
      if (!coverUrl && this.deps.resolveCoverUrl && !controller.signal.aborted) {
        try {
          const resolved = await this.deps.resolveCoverUrl(track, controller.signal)
          if (resolved && resolved.trim()) coverUrl = resolved.trim()
        } catch {
          // Best-effort only
        }
      }
      if (coverUrl && this.deps.fetchCover && !controller.signal.aborted) {
        let coverPart: string | null = null
        try {
          const fetched: FetchedCover | null = await this.deps.fetchCover(coverUrl, controller.signal)
          if (fetched && fetched.bytes.byteLength > 0 && !controller.signal.aborted) {
            coverPart = path.join(this.deps.filePool.rootDir, `${randomUUID()}.part`)
            await fs.writeFile(coverPart, fetched.bytes)
            const coverKey = buildCoverFileKey(coverUrl, fetched.ext)
            const adoptedCover = await this.deps.filePool.adoptFromTemp('covers', coverPart, coverKey, scope)
            coverPart = null
            adoptedCoverKey = adoptedCover.fileKey
          }
        } catch {
          if (coverPart) await fs.unlink(coverPart).catch(() => {})
        }
      }

      // Best-effort lyric fetch (only persist inside commit check if task still exists!)
      let fetchedLyric: AnyListen.Music.LyricInfo | null = null
      if (this.deps.fetchLyric && !existingSnapshot?.hasLyric && !controller.signal.aborted) {
        try {
          const lyric = await this.deps.fetchLyric(track)
          if (lyric && lyric.lyric.trim().length > 0) fetchedLyric = lyric
        } catch {
          // Best-effort only
        }
      }

      if (controller.signal.aborted) return

      // Re-read latestTask and latestExisting immediately before committing to prevent:
      // 1) resurrecting isSingle=true after an in-flight removeSingleTracks
      // 2) overwriting a concurrently committed higher-quality file
      const releaseAfterCommit: Array<{ kind: 'audio' | 'covers'; fileKey: string }> = []
      await this.withScopeMutationLock(scope, async () => {
        const latestTask = (await this.deps.db.dlListTasks()).find((t) => t.trackKey === task.trackKey) ?? null
        const latestExisting = await this.deps.db.dlGetTrack(task.trackKey)

        if (!latestTask || !isActiveTaskStatus(latestTask.status)) {
          if (adoptedAudioKey && adoptedAudioKey !== latestExisting?.audioFileKey) {
            releaseAfterCommit.push({ kind: 'audio', fileKey: adoptedAudioKey })
          }
          if (adoptedCoverKey && adoptedCoverKey !== latestExisting?.coverFileKey) {
            releaseAfterCommit.push({ kind: 'covers', fileKey: adoptedCoverKey })
          }
          return
        }

        const latestHasValidFile =
          latestExisting != null &&
          (latestExisting.audioFileKey !== existingSnapshot?.audioFileKey || existingHasFile)

        if (
          latestExisting &&
          latestHasValidFile &&
          qualityRank(latestExisting.actualQuality) >= qualityRank(downloaded!.actualQuality)
        ) {
          if (adoptedAudioKey && adoptedAudioKey !== latestExisting.audioFileKey) {
            releaseAfterCommit.push({ kind: 'audio', fileKey: adoptedAudioKey })
          }
          if (adoptedCoverKey && adoptedCoverKey !== latestExisting.coverFileKey) {
            releaseAfterCommit.push({ kind: 'covers', fileKey: adoptedCoverKey })
          }
          if (latestTask.targetSingle) await this.deps.db.dlMarkSingle(task.trackKey)
          if (qualityRank(latestTask.requestedQuality) > qualityRank(task.requestedQuality)) {
            await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
              status: 'queued',
              progressBytes: 0,
              totalBytes: 0,
              retryCount: 0,
              errorMessage: null,
            })
          } else {
            for (const colId of latestTask.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'completed')
            }
            await this.deps.db.dlDeleteTask(latestTask.taskId)
          }
          return
        }

        const lyricKey = resolveTrackLyricKey(track, task.trackKey)
        const now = Date.now()
        if (fetchedLyric) {
          await this.deps.db.saveDownloadedLyric(lyricKey, fetchedLyric)
        }
        const replaced = await this.deps.db.dlUpsertTrack({
          trackKey: task.trackKey,
          musicId: lyricKey,
          source: task.source,
          name: task.name,
          singer: task.singer,
          albumName: track.meta.albumName ?? null,
          interval: track.interval ?? null,
          trackJson: latestTask.trackJson,
          isSingle: latestTask.targetSingle,
          requestedQuality: latestTask.requestedQuality,
          actualQuality: downloaded!.actualQuality,
          audioFileKey: downloaded!.audioFileKey,
          audioExt: downloaded!.audioExt,
          audioSizeBytes: downloaded!.audioSizeBytes,
          coverFileKey: adoptedCoverKey ?? latestExisting?.coverFileKey ?? null,
          coverUrl,
          hasLyric: Boolean(fetchedLyric) || Boolean(latestExisting?.hasLyric),
          singleAddedAt: latestTask.targetSingle ? now : null,
          downloadedAt: now,
          updatedAt: now,
        })
        if (replaced.audioFileKey && replaced.audioFileKey !== downloaded!.audioFileKey) {
          releaseAfterCommit.push({ kind: 'audio', fileKey: replaced.audioFileKey })
        }
        if (replaced.coverFileKey && replaced.coverFileKey !== (adoptedCoverKey ?? latestExisting?.coverFileKey)) {
          releaseAfterCommit.push({ kind: 'covers', fileKey: replaced.coverFileKey })
        }

        if (qualityRank(latestTask.requestedQuality) > qualityRank(task.requestedQuality)) {
          await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
            status: 'queued',
            progressBytes: 0,
            totalBytes: 0,
            retryCount: 0,
            errorMessage: null,
          })
        } else {
          for (const colId of latestTask.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'completed')
          }
          await this.deps.db.dlDeleteTask(latestTask.taskId)
        }
      })

      committed = true
      clearDownloadTrackMissing(scope, task.trackKey)
      for (const item of releaseAfterCommit) {
        await this.deps.filePool.release(item.kind, item.fileKey, scope).catch(() => {})
      }
      await this.syncAccountActiveFlag(scope, worker.key)
      await this.emitImmediate(scope)
    } catch (err) {
      if (partPath) {
        await fs.unlink(partPath).catch(() => {})
        partPath = null
      }
      if (controller.signal.aborted || this.disposed) return
      await this.handleWorkerFailure(scope, task, err, worker.key)
    } finally {
      if (partPath) {
        await fs.unlink(partPath).catch(() => {})
      }
      if (!committed && (adoptedAudioKey || adoptedCoverKey)) {
        const latestExisting = await this.runInScope(scope, () => this.deps.db.dlGetTrack(task.trackKey))
        if (adoptedAudioKey && adoptedAudioKey !== latestExisting?.audioFileKey) {
          await this.deps.filePool.release('audio', adoptedAudioKey, scope).catch(() => {})
        }
        if (adoptedCoverKey && adoptedCoverKey !== latestExisting?.coverFileKey) {
          await this.deps.filePool.release('covers', adoptedCoverKey, scope).catch(() => {})
        }
      }
      this.activeWorkers.delete(worker.key)
      if (!this.disposed) {
        void this.pump()
      }
    }
  }

  private async finishWithoutOverwrite(scope: string, task: AnyListen.DownloadV2.DownloadTaskRecord, currentWorkerKey?: string): Promise<void> {
    await this.withScopeMutationLock(scope, async () => {
      const latestTask = (await this.deps.db.dlListTasks()).find((t) => t.trackKey === task.trackKey)
      if (!latestTask || !isActiveTaskStatus(latestTask.status)) return
      if (qualityRank(latestTask.requestedQuality) > qualityRank(task.requestedQuality)) {
        await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
          status: 'queued',
          progressBytes: 0,
          totalBytes: 0,
          retryCount: 0,
          errorMessage: null,
        })
        return
      }
      if (latestTask.targetSingle) await this.deps.db.dlMarkSingle(task.trackKey)
      for (const colId of latestTask.targetCollections) {
        await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'completed')
      }
      await this.deps.db.dlDeleteTask(latestTask.taskId)
    })
    await this.syncAccountActiveFlag(scope, currentWorkerKey)
    await this.emitImmediate(scope)
  }

  private async handleWorkerFailure(
    scope: string,
    task: AnyListen.DownloadV2.DownloadTaskRecord,
    err: unknown,
    currentWorkerKey?: string
  ): Promise<void> {
    const message = toFriendlyErrorMessage(err)
    let scheduledRetryTaskId: string | null = null
    let scheduledRetryAttempt = 0

    await this.withScopeMutationLock(scope, async () => {
      const latestTask = (await this.deps.db.dlListTasks()).find((t) => t.taskId === task.taskId)
      if (!latestTask || !isActiveTaskStatus(latestTask.status)) return

      const existingSnapshot = await this.deps.db.dlGetTrack(task.trackKey)
      const existingHasValidFile = existingSnapshot
        ? await this.deps.filePool.hasFile('audio', existingSnapshot.audioFileKey)
        : false

      if (latestTask.retryCount < MAX_AUTO_RETRIES) {
        const nextRetry = latestTask.retryCount + 1
        await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
          status: 'queued',
          errorMessage: message,
          retryCount: nextRetry,
          progressBytes: 0,
        })
        scheduledRetryTaskId = latestTask.taskId
        scheduledRetryAttempt = nextRetry
      } else {
        await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
          status: 'failed',
          errorMessage: message,
        })
        const colStatus: AnyListen.DownloadV2.DownloadCollectionTrackStatus = existingHasValidFile
          ? 'completed'
          : 'failed'
        for (const colId of latestTask.targetCollections) {
          await this.deps.db.dlUpdateCollectionTrackStatus(colId, latestTask.trackKey, colStatus)
        }
      }
    })

    if (scheduledRetryTaskId && !this.disposed) {
      const key = workerKey(scope, scheduledRetryTaskId)
      this.clearRetryTimer(scope, scheduledRetryTaskId)
      const delayMs = computeRetryDelayMs(this.retryDelayMs, scheduledRetryAttempt)
      const timer = setTimeout(() => {
        this.retryTimers.delete(key)
        void this.pump()
      }, delayMs)
      timer.unref?.()
      this.retryTimers.set(key, timer)
    }

    await this.syncAccountActiveFlag(scope, currentWorkerKey)
    await this.emitImmediate(scope)
  }

  private clearRetryTimer(scope: string, taskId: string): void {
    const key = workerKey(scope, taskId)
    const timer = this.retryTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      this.retryTimers.delete(key)
    }
  }

  private abortWorker(scope: string, taskId: string, reason: AbortReason): void {
    const worker = this.activeWorkers.get(workerKey(scope, taskId))
    if (!worker) return
    worker.abortReason = reason
    worker.controller.abort()
  }

  private abortWorkersForTrack(scope: string, trackKey: string, reason: AbortReason): void {
    for (const worker of this.activeWorkers.values()) {
      if (worker.scope === scope && worker.trackKey === trackKey) {
        this.clearRetryTimer(scope, worker.taskId)
        worker.abortReason = reason
        worker.controller.abort()
      }
    }
  }

  private async releaseOrphanAssets(scope: string, orphans: AnyListen.DownloadV2.DownloadOrphanAsset[]): Promise<void> {
    for (const orphan of orphans) {
      clearDownloadTrackMissing(scope, orphan.trackKey)
      if (orphan.audioFileKey) {
        await this.deps.filePool.release('audio', orphan.audioFileKey, scope)
      }
      if (orphan.coverFileKey) {
        await this.deps.filePool.release('covers', orphan.coverFileKey, scope)
      }
    }
  }

  private async syncAccountActiveFlag(scope: string, excludeWorkerKey?: string): Promise<void> {
    const hasPending = await this.runInScope(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      return tasks.some((t) => isActiveTaskStatus(t.status))
    })
    const hasActiveWorker = [...this.activeWorkers.values()].some(
      (w) => w.scope === scope && w.key !== excludeWorkerKey
    )
    await this.deps.filePool.setAccountHasPendingTasks(scope, hasPending || hasActiveWorker)
  }

  private emitThrottled(scope: string): void {
    if (this.listeners.size === 0 || this.disposed) return
    if (this.emitTimers.has(scope)) return
    const timer = setTimeout(() => {
      this.emitTimers.delete(scope)
      void this.emitImmediate(scope)
    }, this.emitThrottleMs)
    timer.unref?.()
    this.emitTimers.set(scope, timer)
  }

  private async emitImmediate(scope: string): Promise<void> {
    const existingTimer = this.emitTimers.get(scope)
    if (existingTimer) {
      clearTimeout(existingTimer)
      this.emitTimers.delete(scope)
    }
    if (this.listeners.size === 0 || this.disposed) return
    try {
      const overview = await this.getOverview(scope)
      for (const listener of this.listeners) {
        try {
          listener(scope, overview)
        } catch {
          // Isolate faulty state listeners.
        }
      }
    } catch {
      // Avoid breaking scheduler state transitions if listener emission fails.
    }
  }
}
