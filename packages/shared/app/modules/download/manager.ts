import { randomUUID } from 'node:crypto'

import { DownloadEnricher } from './downloadEnricher'
import {
  dedupeTracks,
  isForbiddenCollectionId,
  parseMusicInfo,
  resolveTrackLyricKey,
  type DownloadAssetMissingTracker,
} from './downloadHelpers'
import { DownloadReuse } from './downloadReuse'
import { DownloadScheduler } from './downloadScheduler'
import { DownloadWorker } from './downloadWorker'
import { clearDownloadTrackMissing, isDownloadTrackMissing } from './playbackAsset'
import { qualityRank } from './quality'
import type { DownloadDependencies, DownloadStateListener } from './types'

export {
  computeRetryDelayMs,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_RETRY_DELAY_MS,
  DISK_LOW_ERROR_MESSAGE,
  MAX_AUTO_RETRIES,
} from './downloadHelpers'

export class DownloadManager {
  private readonly deps: DownloadDependencies
  private readonly assetTracker: DownloadAssetMissingTracker
  private readonly scheduler: DownloadScheduler
  private readonly enricher: DownloadEnricher
  private readonly reuse: DownloadReuse
  private readonly worker: DownloadWorker

  constructor(deps: DownloadDependencies) {
    this.deps = deps
    this.assetTracker = {
      isMissing: isDownloadTrackMissing,
      clearMissing: clearDownloadTrackMissing,
    }
    this.scheduler = new DownloadScheduler({
      deps,
      getOverview: (scope) => this.getOverview(scope),
      onDispatchWorker: (worker, task) => this.worker.runWorker(worker, task),
    })
    this.enricher = new DownloadEnricher({
      deps,
      withScopeMutationLock: (scope, fn) => this.scheduler.withScopeMutationLock(scope, fn),
      isDisposed: () => this.scheduler.isDisposed(),
      getDisposeSignal: () => this.scheduler.getDisposeSignal(),
    })
    this.reuse = new DownloadReuse({
      deps,
      withScopeMutationLock: (scope, fn) => this.scheduler.withScopeMutationLock(scope, fn),
      enricher: this.enricher,
      assetTracker: this.assetTracker,
    })
    this.worker = new DownloadWorker({
      deps,
      scheduler: this.scheduler,
      enricher: this.enricher,
      assetTracker: this.assetTracker,
    })
  }

  async init(): Promise<void> {
    this.scheduler.markInitialized()
    await this.deps.filePool.init()
    const scopes = this.deps.filePool.getActiveAccounts()
    for (const scope of scopes) {
      await this.scheduler.runInScope(scope, async () => {
        await this.deps.db.dlResetInterruptedTasks()
        const tasks = await this.deps.db.dlListTasks()
        for (const task of tasks) {
          if (task.status !== 'queued') continue
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'queued')
          }
        }
      })
      await this.scheduler.syncAccountActiveFlag(scope)
    }
    await this.deps.filePool.cleanupOrphanPartFiles()
    await this.scheduler.pump()
  }

  dispose(): void {
    this.scheduler.dispose()
  }

  onStateChanged(listener: DownloadStateListener): () => void {
    return this.scheduler.onStateChanged(listener)
  }

  notifyForegroundPlaybackActive(active: boolean): void {
    this.scheduler.notifyForegroundPlaybackActive(active)
  }

  async getOverview(scope: string): Promise<AnyListen.DownloadV2.DownloadOverview> {
    const overview = await this.scheduler.runInScope(scope, () => this.deps.db.dlGetOverview())
    return {
      ...overview,
      singles: overview.singles.map((track) =>
        this.assetTracker.isMissing(scope, track.trackKey) ? { ...track, fileMissing: true } : track
      ),
    }
  }

  async getCollection(
    scope: string,
    collectionId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null> {
    return this.scheduler.runInScope(scope, () => this.deps.db.dlGetCollection(collectionId))
  }

  async findAutoSyncCollectionByUserListId(
    scope: string,
    userListId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null> {
    return this.scheduler.runInScope(scope, () => this.deps.db.dlFindAutoSyncCollectionByUserListId(userListId))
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
    const updated = await this.scheduler.withScopeMutationLock(scope, () =>
      this.deps.db.dlUpdateCollectionMeta(collectionId, patch)
    )
    if (updated) {
      await this.scheduler.emitImmediate(scope)
    }
    return updated
  }

  async getCollectionTracks(
    scope: string,
    collectionId: string
  ): Promise<AnyListen.DownloadV2.DownloadCollectionTrackRecord[]> {
    const tracks = await this.scheduler.runInScope(scope, () => this.deps.db.dlGetCollectionTracks(collectionId))
    return tracks.map((ct) =>
      ct.track && this.assetTracker.isMissing(scope, ct.trackKey)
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
      const reused = await this.reuse.trySatisfyWithoutNetwork(scope, trackKey, track, req.quality, { asSingle })
      if (reused) continue
      await this.upsertQueuedTask(scope, trackKey, track, req.quality, asSingle, [])
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.scheduler.emitImmediate(scope)
    if (enqueuedAny) {
      await this.scheduler.pump()
    }
  }

  async enqueueCollection(scope: string, req: AnyListen.DownloadV2.EnqueueCollectionRequest): Promise<void> {
    const { collection, quality } = req
    if (isForbiddenCollectionId(collection.sourceListId) || isForbiddenCollectionId(collection.collectionId)) {
      throw new Error(`Collection "${collection.sourceListId}" cannot be downloaded`)
    }

    const items = dedupeTracks(req.tracks)
    const now = Date.now()
    const targetItems = await this.scheduler.withScopeMutationLock(scope, async () => {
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
      const reused = await this.reuse.trySatisfyWithoutNetwork(scope, trackKey, track, quality, {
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
    await this.scheduler.emitImmediate(scope)
    if (enqueuedAny) {
      await this.scheduler.pump()
    }
  }

  async upgradeCollectionQuality(
    scope: string,
    collectionId: string,
    newQuality: AnyListen.DownloadV2.DownloadQuality
  ): Promise<void> {
    const colTracks = await this.scheduler.withScopeMutationLock(scope, async () => {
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
      const existing = ct.track ?? (await this.scheduler.runInScope(scope, () => this.deps.db.dlGetTrack(ct.trackKey)))
      const hasValidFile = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
      if (existing && hasValidFile && qualityRank(existing.actualQuality) >= qualityRank(newQuality)) {
        if (ct.status !== 'completed') {
          await this.scheduler.withScopeMutationLock(scope, async () => {
            await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'completed')
          })
        }
        continue
      }

      const reused = await this.reuse.trySatisfyWithoutNetwork(scope, ct.trackKey, track, newQuality, {
        asSingle: false,
        collectionId,
      })
      if (reused) continue

      await this.scheduler.withScopeMutationLock(scope, async () => {
        await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'queued')
      })
      await this.upsertQueuedTask(scope, ct.trackKey, track, newQuality, false, [collectionId])
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.scheduler.emitImmediate(scope)
    if (enqueuedAny) {
      await this.scheduler.pump()
    }
  }

  async retryCollectionFailed(scope: string, collectionId: string): Promise<void> {
    const payload = await this.scheduler.withScopeMutationLock(scope, async () => {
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
      const reused = await this.reuse.trySatisfyWithoutNetwork(scope, ct.trackKey, track, payload.col.preferredQuality, {
        asSingle: false,
        collectionId,
      })
      if (reused) continue

      const task = await this.upsertQueuedTask(scope, ct.trackKey, track, payload.col.preferredQuality, false, [
        collectionId,
      ])
      await this.scheduler.withScopeMutationLock(scope, async () => {
        await this.deps.db.dlUpdateCollectionTrackStatus(collectionId, ct.trackKey, 'queued')
        if (task.status === 'paused' || task.status === 'waiting_wifi' || task.status === 'failed') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null, retryCount: 0 })
        }
      })
      this.scheduler.clearRetryTimer(scope, task.taskId)
      enqueuedAny = true
    }

    if (enqueuedAny) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.scheduler.emitImmediate(scope)
    if (enqueuedAny) {
      await this.scheduler.pump()
    }
  }

  pauseTask(scope: string, taskId: string | 'all'): Promise<void> {
    return this.scheduler.pauseTask(scope, taskId)
  }

  resumeTask(scope: string, taskId: string | 'all'): Promise<void> {
    return this.scheduler.resumeTask(scope, taskId)
  }

  retryTask(scope: string, taskId: string | 'all'): Promise<void> {
    return this.scheduler.retryTask(scope, taskId)
  }

  cancelTask(scope: string, taskId: string | 'all'): Promise<void> {
    return this.scheduler.cancelTask(scope, taskId)
  }

  async removeSingleTracks(scope: string, trackKeys: string[]): Promise<void> {
    if (trackKeys.length === 0) return
    const { orphans, survivingTaskTrackKeys } = await this.scheduler.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlRemoveSingleAndCollectOrphans(trackKeys)
      const surviving = new Set((await this.deps.db.dlListTasks()).map((t) => t.trackKey))
      return { orphans: removed, survivingTaskTrackKeys: surviving }
    })

    for (const trackKey of trackKeys) {
      if (!survivingTaskTrackKeys.has(trackKey)) {
        this.scheduler.abortWorkersForTrack(scope, trackKey, 'cancel')
      }
    }

    await this.releaseOrphanAssets(scope, orphans)
    await this.scheduler.syncAccountActiveFlag(scope)
    await this.scheduler.emitImmediate(scope)
  }

  async removeCollection(scope: string, collectionId: string): Promise<void> {
    const { orphans, survivingTaskTrackKeys } = await this.scheduler.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlRemoveCollectionAndCollectOrphans(collectionId)
      const surviving = new Set((await this.deps.db.dlListTasks()).map((t) => t.trackKey))
      return { orphans: removed, survivingTaskTrackKeys: surviving }
    })

    this.scheduler.abortUnlistedWorkers(scope, survivingTaskTrackKeys, 'cancel')
    await this.releaseOrphanAssets(scope, orphans)
    await this.scheduler.syncAccountActiveFlag(scope)
    await this.scheduler.emitImmediate(scope)
  }

  async detachTrackFromCollection(scope: string, collectionId: string, trackKey: string): Promise<void> {
    const { orphans, taskStillExists } = await this.scheduler.withScopeMutationLock(scope, async () => {
      const removed = await this.deps.db.dlDetachTrackFromCollectionAndCollectOrphans(collectionId, trackKey)
      const exists = (await this.deps.db.dlListTasks()).some((t) => t.trackKey === trackKey)
      return { orphans: removed, taskStillExists: exists }
    })

    if (!taskStillExists) {
      this.scheduler.abortWorkersForTrack(scope, trackKey, 'cancel')
    }

    await this.releaseOrphanAssets(scope, orphans)
    await this.scheduler.syncAccountActiveFlag(scope)
    await this.scheduler.emitImmediate(scope)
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
    return this.scheduler.withScopeMutationLock(scope, () =>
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

  private async releaseOrphanAssets(scope: string, orphans: AnyListen.DownloadV2.DownloadOrphanAsset[]): Promise<void> {
    for (const orphan of orphans) {
      this.assetTracker.clearMissing(scope, orphan.trackKey)
      if (orphan.audioFileKey) {
        await this.deps.filePool.release('audio', orphan.audioFileKey, scope)
      }
      if (orphan.coverFileKey) {
        await this.deps.filePool.release('covers', orphan.coverFileKey, scope)
      }
    }
  }
}
