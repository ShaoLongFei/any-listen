import { normalizeCoverUrl } from '@koda/common/coverUrl'

import { resolveCanonicalTrackId, type TrackId } from '../../../stores/entitiesCore'

export interface CoverFetchRequest {
  readonly musicInfo: Koda.Music.MusicInfo
  readonly listId?: string | null
  readonly source?: Koda.Player.SourceType | null
  readonly isRefresh?: boolean
}

export interface CoverSchedulerDeps {
  readonly getCachedUrl: (trackId: TrackId, musicInfo: Koda.Music.MusicInfo) => string | null
  readonly fetchCover: (request: CoverFetchRequest) => Promise<Koda.IPCMusic.MusicPicInfo>
  readonly delayMs?: number
  readonly maxConcurrency?: number
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  readonly clearTimer?: (id: ReturnType<typeof setTimeout>) => void
}

interface TrackSubscriber {
  readonly onUrl: (url: string) => void
  readonly request: CoverFetchRequest
  failed: boolean
  lastUrl: string | null
}

/**
 * Coalesced, batched cover fetch scheduler replacing per-row global event listeners & timers.
 * - Zero per-row global event listeners (external cover/provider updates funnel through two methods).
 * - Deduplicates concurrent visible rows requesting the same canonical `TrackId` into ONE IPC call.
 * - Batches delayed requests via a SINGLE shared timer with bounded concurrency.
 */
export class CoverFetchScheduler {
  private readonly subscribersByTrack = new Map<TrackId, Set<TrackSubscriber>>()
  private readonly pendingBatch = new Map<TrackId, CoverFetchRequest>()
  private readonly inFlight = new Set<TrackId>()
  private readonly queuedOrder: TrackId[] = []
  private readonly queuedRequests = new Map<TrackId, CoverFetchRequest>()

  private activeCount = 0
  private batchTimer: ReturnType<typeof setTimeout> | null = null

  private readonly delayMs: number
  private readonly maxConcurrency: number
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void

  constructor(private readonly deps: CoverSchedulerDeps) {
    this.delayMs = deps.delayMs ?? 150
    this.maxConcurrency = Math.max(1, deps.maxConcurrency ?? 6)
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id))
  }

  get activeSubscriptionCount(): number {
    let count = 0
    for (const set of this.subscribersByTrack.values()) {
      count += set.size
    }
    return count
  }

  get pendingCount(): number {
    return this.pendingBatch.size + this.queuedRequests.size
  }

  request(request: CoverFetchRequest, onUrl: (url: string) => void): () => void {
    const trackId = resolveCanonicalTrackId(request.musicInfo)

    if (!request.isRefresh) {
      const cached = this.deps.getCachedUrl(trackId, request.musicInfo)
      if (cached && normalizeCoverUrl(cached)) {
        onUrl(cached)
        return () => {}
      }
      const existing = normalizeCoverUrl(request.musicInfo.meta.picUrl)
      if (existing) {
        onUrl(existing)
        return () => {}
      }
    }

    const subscriber: TrackSubscriber = {
      onUrl,
      request,
      failed: false,
      lastUrl: request.musicInfo.meta.picUrl ?? null,
    }

    let bucket = this.subscribersByTrack.get(trackId)
    if (!bucket) {
      bucket = new Set()
      this.subscribersByTrack.set(trackId, bucket)
    }
    bucket.add(subscriber)

    if (!request.musicInfo.meta.unparsed) {
      this.enqueueDelayed(trackId, request)
    }

    return () => {
      const set = this.subscribersByTrack.get(trackId)
      if (!set) return
      set.delete(subscriber)
      if (set.size === 0) {
        this.subscribersByTrack.delete(trackId)
        this.pendingBatch.delete(trackId)
        this.queuedRequests.delete(trackId)
      }
    }
  }

  /**
   * Called by the single global entity/metadata update hook when a track's cover or parsed state updates.
   */
  notifyTrackUpdated(trackId: TrackId, track: Koda.Music.MusicInfo): void {
    const bucket = this.subscribersByTrack.get(trackId)
    if (!bucket || bucket.size === 0) return

    const normalized = normalizeCoverUrl(track.meta.picUrl)
    if (normalized) {
      this.deliverUrl(trackId, normalized)
      return
    }

    // If a previously unparsed track finished parsing without a cover URL, schedule a fetch now.
    if (!track.meta.unparsed) {
      for (const sub of bucket) {
        if (sub.request.musicInfo.meta.unparsed) {
          this.enqueueDelayed(trackId, { ...sub.request, musicInfo: track })
          break
        }
      }
    }
  }

  /**
   * Called by the single global `extensionEvent('resourceListUpdated')` hook when pic providers become available.
   */
  retryFailed(): void {
    for (const [trackId, bucket] of this.subscribersByTrack.entries()) {
      for (const sub of bucket) {
        if (sub.failed) {
          sub.failed = false
          this.enqueueDelayed(trackId, sub.request)
          break
        }
      }
    }
  }

  /**
   * Flush the coalesced batch immediately (useful for tests or eager sync).
   */
  flushNow(): void {
    if (this.batchTimer !== null) {
      this.clearTimer(this.batchTimer)
      this.batchTimer = null
    }
    this.flushBatch()
  }

  clear(): void {
    if (this.batchTimer !== null) {
      this.clearTimer(this.batchTimer)
      this.batchTimer = null
    }
    this.subscribersByTrack.clear()
    this.pendingBatch.clear()
    this.queuedOrder.length = 0
    this.queuedRequests.clear()
    this.inFlight.clear()
  }

  private enqueueDelayed(trackId: TrackId, request: CoverFetchRequest): void {
    if (this.inFlight.has(trackId) || this.queuedRequests.has(trackId)) return
    const prev = this.pendingBatch.get(trackId)
    if (!prev || request.isRefresh) {
      this.pendingBatch.set(trackId, request)
    }
    if (this.batchTimer === null) {
      this.batchTimer = this.setTimer(() => {
        this.batchTimer = null
        this.flushBatch()
      }, this.delayMs)
    }
  }

  private flushBatch(): void {
    if (this.pendingBatch.size === 0) return
    const entries = Array.from(this.pendingBatch.entries())
    this.pendingBatch.clear()

    for (const [trackId, request] of entries) {
      const bucket = this.subscribersByTrack.get(trackId)
      if (!bucket || bucket.size === 0) continue
      if (this.inFlight.has(trackId) || this.queuedRequests.has(trackId)) continue
      this.queuedRequests.set(trackId, request)
      this.queuedOrder.push(trackId)
    }
    this.pumpQueue()
  }

  private pumpQueue(): void {
    while (this.activeCount < this.maxConcurrency && this.queuedOrder.length > 0) {
      const trackId = this.queuedOrder.shift()!
      const request = this.queuedRequests.get(trackId)
      this.queuedRequests.delete(trackId)
      if (!request) continue

      const bucket = this.subscribersByTrack.get(trackId)
      if (!bucket || bucket.size === 0) continue

      this.inFlight.add(trackId)
      this.activeCount += 1

      void this.deps
        .fetchCover(request)
        .then((urlInfo) => {
          const normalized = normalizeCoverUrl(urlInfo.url)
          if (normalized) {
            this.deliverUrl(trackId, normalized)
          } else if (urlInfo.url) {
            this.deliverUrl(trackId, urlInfo.url)
          }
        })
        .catch(() => {
          const activeBucket = this.subscribersByTrack.get(trackId)
          if (!activeBucket) return
          for (const sub of activeBucket) {
            sub.failed = true
          }
        })
        .finally(() => {
          this.inFlight.delete(trackId)
          this.activeCount -= 1
          this.pumpQueue()
        })
    }
  }

  private deliverUrl(trackId: TrackId, url: string): void {
    const bucket = this.subscribersByTrack.get(trackId)
    if (!bucket) return
    for (const sub of Array.from(bucket)) {
      if (sub.lastUrl === url) continue
      sub.failed = false
      sub.lastUrl = url
      // Auto-unsubscribe once delivered so list row closures never leak in subscribersByTrack.
      bucket.delete(sub)
      sub.onUrl(url)
    }
    if (bucket.size === 0) {
      this.subscribersByTrack.delete(trackId)
      this.pendingBatch.delete(trackId)
      this.queuedRequests.delete(trackId)
    }
  }
}
