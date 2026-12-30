import type { DownloadEnricher } from './downloadEnricher'
import { resolveTrackLyricKey, type DownloadAssetMissingTracker } from './downloadHelpers'
import { buildAudioFileKey, qualityRank } from './quality'
import type { DownloadDependencies } from './types'

type ReuseDeps = Pick<DownloadDependencies, 'runInScope' | 'db' | 'filePool' | 'findSharedCacheAudio'>

export interface DownloadReuseOptions {
  deps: ReuseDeps
  withScopeMutationLock: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  enricher: DownloadEnricher
  assetTracker: DownloadAssetMissingTracker
}

export class DownloadReuse {
  private readonly deps: ReuseDeps
  private readonly withScopeMutationLock: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  private readonly enricher: DownloadEnricher
  private readonly assetTracker: DownloadAssetMissingTracker

  constructor(opts: DownloadReuseOptions) {
    this.deps = opts.deps
    this.withScopeMutationLock = opts.withScopeMutationLock
    this.enricher = opts.enricher
    this.assetTracker = opts.assetTracker
  }

  async trySatisfyWithoutNetwork(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo,
    requestedQuality: AnyListen.DownloadV2.DownloadQuality,
    target: { asSingle: boolean; collectionId?: string }
  ): Promise<boolean> {
    const requestedRank = qualityRank(requestedQuality)
    const existing = await this.deps.runInScope(scope, () => this.deps.db.dlGetTrack(trackKey))
    if (
      existing &&
      qualityRank(existing.actualQuality) >= requestedRank &&
      (await this.deps.filePool.hasFile('audio', existing.audioFileKey))
    ) {
      this.assetTracker.clearMissing(scope, trackKey)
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
      await this.enricher.backfillCoverAndLyric(scope, trackKey, track)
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
          await this.enricher.backfillCoverAndLyric(scope, trackKey, track)
          return true
        } catch {
          // Invalid or placeholder shared cache file: fall back to normal download.
        }
      }
    }

    return false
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
      this.assetTracker.clearMissing(scope, trackKey)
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
}
