import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import type { DownloadEnricher } from './downloadEnricher'
import {
  GENERIC_ERROR_MESSAGE,
  isActiveTaskStatus,
  MAX_AUTO_RETRIES,
  resolveTrackLyricKey,
  resolveTrackMusicInfo,
  toFriendlyErrorMessage,
  UNAVAILABLE_ERROR_MESSAGE,
  type ActiveWorker,
  type DownloadAssetMissingTracker,
} from './downloadHelpers'
import type { DownloadScheduler } from './downloadScheduler'
import { buildAudioFileKey, qualityFallbackChain, qualityRank } from './quality'
import type { DownloadDependencies, ResolvedAudioStream } from './types'

export const writeTempFileFromStream = async (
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
    // Namespace call preserves test monkey-patching on fs.open (Probe 2).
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

export interface DownloadWorkerOptions {
  deps: DownloadDependencies
  scheduler: DownloadScheduler
  enricher: DownloadEnricher
  assetTracker: DownloadAssetMissingTracker
}

export class DownloadWorker {
  private readonly deps: DownloadDependencies
  private readonly scheduler: DownloadScheduler
  private readonly enricher: DownloadEnricher
  private readonly assetTracker: DownloadAssetMissingTracker

  constructor(opts: DownloadWorkerOptions) {
    this.deps = opts.deps
    this.scheduler = opts.scheduler
    this.enricher = opts.enricher
    this.assetTracker = opts.assetTracker
  }

  async runWorker(worker: ActiveWorker, task: Koda.DownloadV2.DownloadTaskRecord): Promise<void> {
    const { scope, controller } = worker
    let adoptedAudioKey: string | null = null
    let adoptedCoverKey: string | null = null
    let committed = false
    let partPath: string | null = null

    try {
      const existingSnapshot = await this.scheduler.runInScope(scope, () => this.deps.db.dlGetTrack(task.trackKey))
      const existingHasFile = existingSnapshot
        ? await this.deps.filePool.hasFile('audio', existingSnapshot.audioFileKey)
        : false
      const existingValid = existingSnapshot != null && existingHasFile
      const existingRank = existingValid ? qualityRank(existingSnapshot.actualQuality) : 0

      const track = resolveTrackMusicInfo(task.track, existingSnapshot)
      if (!track) {
        throw new Error(GENERIC_ERROR_MESSAGE)
      }

      if (controller.signal.aborted) return

      const candidates = qualityFallbackChain(task.requestedQuality)
      let downloaded: {
        audioFileKey: string
        actualQuality: Koda.DownloadV2.DownloadQuality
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
        await this.scheduler.runInScope(scope, () =>
          this.deps.db.dlUpdateTaskStatus(task.taskId, {
            status: 'downloading',
            progressBytes: 0,
            totalBytes,
          })
        )
        this.scheduler.emitEvent(scope, {
          type: 'task_updated',
          task: {
            ...task,
            status: 'downloading',
            progressBytes: 0,
            totalBytes,
            updatedAt: Date.now(),
          },
        })

        partPath = path.join(this.deps.filePool.rootDir, `${randomUUID()}.part`)
        let lastProgressPersist = 0
        let lastBytes = 0
        try {
          lastBytes = await writeTempFileFromStream(resolved.stream, partPath, controller.signal, (bytes) => {
            const now = Date.now()
            if (now - lastProgressPersist >= this.scheduler.emitThrottleMs) {
              lastProgressPersist = now
              void this.scheduler
                .runInScope(scope, () => this.deps.db.dlUpdateTaskProgress(task.taskId, bytes, totalBytes))
                .catch(() => {})
            }
            this.scheduler.emitProgressThrottled(scope, {
              type: 'task_progress',
              taskId: task.taskId,
              trackKey: task.trackKey,
              progressBytes: bytes,
              totalBytes,
            })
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
          // Probe 3: persist final progress before entering commit withScopeMutationLock.
          await this.scheduler.runInScope(scope, () =>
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

      // Best-effort cover & lyric fetch via shared enricher (lyric is only persisted inside commit lock).
      const enriched = await this.enricher.fetchCoverAndLyric(scope, track, {
        existingCoverUrl: existingSnapshot?.coverUrl,
        existingCoverFileKey: existingSnapshot?.coverFileKey,
        existingHasLyric: existingSnapshot?.hasLyric,
        skipCoverIfExistingValid: false,
        signal: controller.signal,
      })
      adoptedCoverKey = enriched.adoptedCoverKey
      const coverUrl = enriched.coverUrl
      const fetchedLyric = enriched.fetchedLyric

      if (controller.signal.aborted) return

      // Re-read latestTask and latestExisting immediately before committing to prevent:
      // 1) resurrecting isSingle=true after an in-flight removeSingleTracks
      // 2) overwriting a concurrently committed higher-quality file
      const releaseAfterCommit: Array<{ kind: 'audio' | 'covers'; fileKey: string }> = []
      let committedRecord: Koda.DownloadV2.DownloadedTrackRecord | null = null
      let completedTaskId: string | null = null
      let requeuedTask: Koda.DownloadV2.DownloadTaskRecord | null = null
      let affectedCollectionIds: string[] = []
      await this.scheduler.withScopeMutationLock(scope, async () => {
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
            requeuedTask = {
              ...latestTask,
              status: 'queued',
              progressBytes: 0,
              totalBytes: 0,
              retryCount: 0,
              errorMessage: null,
              updatedAt: Date.now(),
            }
          } else {
            for (const colId of latestTask.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'completed')
            }
            affectedCollectionIds = [...latestTask.targetCollections]
            await this.deps.db.dlDeleteTask(latestTask.taskId)
            completedTaskId = latestTask.taskId
            committedRecord = await this.deps.db.dlGetTrack(task.trackKey)
          }
          return
        }

        const lyricKey = resolveTrackLyricKey(track, task.trackKey)
        const now = Date.now()
        if (fetchedLyric) {
          await this.deps.db.saveDownloadedLyric(lyricKey, fetchedLyric)
        }
        const upsertedRecord: Koda.DownloadV2.DownloadedTrackRecord = {
          trackKey: task.trackKey,
          musicId: lyricKey,
          source: task.source,
          name: task.name,
          singer: task.singer,
          albumName: track.meta.albumName ?? null,
          interval: track.interval ?? null,
          track: latestTask.track,
          isSingle: latestTask.targetSingle || Boolean(latestExisting?.isSingle),
          requestedQuality: latestTask.requestedQuality,
          actualQuality: downloaded!.actualQuality,
          audioFileKey: downloaded!.audioFileKey,
          audioExt: downloaded!.audioExt,
          audioSizeBytes: downloaded!.audioSizeBytes,
          coverFileKey: adoptedCoverKey ?? latestExisting?.coverFileKey ?? null,
          coverUrl,
          hasLyric: Boolean(fetchedLyric) || Boolean(latestExisting?.hasLyric),
          singleAddedAt: latestTask.targetSingle ? now : (latestExisting?.singleAddedAt ?? null),
          downloadedAt: now,
          updatedAt: now,
        }
        const replaced = await this.deps.db.dlUpsertTrack(upsertedRecord)
        committedRecord = (await this.deps.db.dlGetTrack(task.trackKey)) ?? upsertedRecord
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
          requeuedTask = {
            ...latestTask,
            status: 'queued',
            progressBytes: 0,
            totalBytes: 0,
            retryCount: 0,
            errorMessage: null,
            updatedAt: now,
          }
        } else {
          for (const colId of latestTask.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'completed')
          }
          affectedCollectionIds = [...latestTask.targetCollections]
          await this.deps.db.dlDeleteTask(latestTask.taskId)
          completedTaskId = latestTask.taskId
        }
      })

      committed = true
      this.assetTracker.clearMissing(scope, task.trackKey)
      this.scheduler.clearPendingProgressForTask(scope, task.taskId)
      for (const item of releaseAfterCommit) {
        await this.deps.filePool.release(item.kind, item.fileKey, scope).catch(() => {})
      }
      await this.scheduler.syncAccountActiveFlag(scope, worker.key)
      if (committedRecord) {
        const overview = await this.scheduler.runInScope(scope, () => this.deps.db.dlGetOverview())
        const affectedCollections =
          affectedCollectionIds.length > 0
            ? overview.collections.filter((c) => affectedCollectionIds.includes(c.collectionId))
            : undefined
        this.scheduler.emitEvent(scope, {
          type: 'track_completed',
          record: committedRecord,
          completedTaskId,
          totalBytes: overview.totalBytes,
          downloadedQualities: overview.downloadedQualities,
          ...(affectedCollections ? { affectedCollections } : {}),
        })
        if (requeuedTask) {
          this.scheduler.emitEvent(scope, { type: 'task_updated', task: requeuedTask })
        }
      } else {
        await this.scheduler.emitOverviewReset(scope)
      }
    } catch (err) {
      if (partPath) {
        await fs.unlink(partPath).catch(() => {})
        partPath = null
      }
      if (controller.signal.aborted || this.scheduler.isDisposed()) return
      await this.handleWorkerFailure(scope, task, err, worker.key)
    } finally {
      try {
        if (partPath) {
          await fs.unlink(partPath).catch(() => {})
        }
        if (!committed && (adoptedAudioKey || adoptedCoverKey)) {
          const latestExisting = await this.scheduler.runInScope(scope, () => this.deps.db.dlGetTrack(task.trackKey))
          if (adoptedAudioKey && adoptedAudioKey !== latestExisting?.audioFileKey) {
            await this.deps.filePool.release('audio', adoptedAudioKey, scope).catch(() => {})
          }
          if (adoptedCoverKey && adoptedCoverKey !== latestExisting?.coverFileKey) {
            await this.deps.filePool.release('covers', adoptedCoverKey, scope).catch(() => {})
          }
        }
      } catch {
        // Best-effort cleanup during teardown
      } finally {
        this.scheduler.releaseWorkerSlot(worker.key)
        if (!this.scheduler.isDisposed()) {
          void this.scheduler.pump()
        }
      }
    }
  }

  private async finishWithoutOverwrite(
    scope: string,
    task: Koda.DownloadV2.DownloadTaskRecord,
    currentWorkerKey?: string
  ): Promise<void> {
    await this.scheduler.withScopeMutationLock(scope, async () => {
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
    await this.scheduler.syncAccountActiveFlag(scope, currentWorkerKey)
    await this.scheduler.emitOverviewReset(scope)
  }

  private async handleWorkerFailure(
    scope: string,
    task: Koda.DownloadV2.DownloadTaskRecord,
    err: unknown,
    currentWorkerKey?: string
  ): Promise<void> {
    const message = toFriendlyErrorMessage(err)
    let scheduledRetryTaskId: string | null = null
    let scheduledRetryAttempt = 0
    let updatedTask: Koda.DownloadV2.DownloadTaskRecord | null = null
    let touchedCollections = false

    await this.scheduler.withScopeMutationLock(scope, async () => {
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
        updatedTask = {
          ...latestTask,
          status: 'queued',
          errorMessage: message,
          retryCount: nextRetry,
          progressBytes: 0,
          updatedAt: Date.now(),
        }
      } else {
        await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, {
          status: 'failed',
          errorMessage: message,
        })
        const colStatus: Koda.DownloadV2.DownloadCollectionTrackStatus = existingHasValidFile
          ? 'completed'
          : 'failed'
        for (const colId of latestTask.targetCollections) {
          await this.deps.db.dlUpdateCollectionTrackStatus(colId, latestTask.trackKey, colStatus)
          touchedCollections = true
        }
        updatedTask = {
          ...latestTask,
          status: 'failed',
          errorMessage: message,
          updatedAt: Date.now(),
        }
      }
    })

    if (scheduledRetryTaskId && !this.scheduler.isDisposed()) {
      this.scheduler.scheduleRetry(scope, scheduledRetryTaskId, scheduledRetryAttempt)
    }

    this.scheduler.clearPendingProgressForTask(scope, task.taskId)
    await this.scheduler.syncAccountActiveFlag(scope, currentWorkerKey)
    if (updatedTask && !touchedCollections) {
      this.scheduler.emitEvent(scope, { type: 'task_updated', task: updatedTask })
    } else {
      await this.scheduler.emitOverviewReset(scope)
    }
  }
}
