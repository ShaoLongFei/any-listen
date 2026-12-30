export const DEFAULT_TTFA_BUCKETS_MS = [50, 100, 200, 350, 500, 750, 1000, 1500, 2500, 5000, 10000] as const

export interface PlaybackSloTrackerOptions {
  /** Maximum number of TTFA samples retained in the bounded ring buffer. */
  maxTtfaSamples?: number
  /** Maximum number of distinct sources tracked before folding overflow into "__other__". */
  maxSources?: number
  /** Maximum number of recent WS reconnect timestamps retained for rate calculation. */
  maxReconnectSamples?: number
  /** Maximum number of distinct WS clientIds retained for reconnect detection. */
  maxTrackedClients?: number
  /** Sliding window duration in ms for reconnects-per-minute calculation. */
  reconnectWindowMs?: number
  /** Custom histogram bucket upper bounds (ms). */
  ttfaBucketsMs?: readonly number[]
}

export interface HistogramBucket {
  le: number
  count: number
}

export interface TtfaSnapshot {
  samples: number
  totalSamples: number
  p50Ms: number | null
  p95Ms: number | null
  p99Ms: number | null
  minMs: number | null
  maxMs: number | null
  avgMs: number | null
  sumMs: number
  buckets: HistogramBucket[]
}

export interface FirstPlaySnapshot {
  attempts: number
  succeeded: number
  failed: number
  successRate: number | null
}

export interface SourceSloSnapshot {
  sourceId: string
  attempts: number
  hits: number
  errors: number
  previewInterceptions: number
  hitRate: number | null
  errorRate: number | null
  previewInterceptionRate: number | null
}

export interface CacheSloSnapshot {
  hits: number
  misses: number
  total: number
  hitRate: number | null
}

export interface WebSocketSloSnapshot {
  activeConnections: number
  totalConnections: number
  reconnects: number
  disconnects: number
  reconnectRate: number | null
  reconnectsPerMinute: number
}

export interface PlaybackSloSnapshot {
  ttfa: TtfaSnapshot
  firstPlay: FirstPlaySnapshot
  cache: CacheSloSnapshot
  websocket: WebSocketSloSnapshot
  sources: SourceSloSnapshot[]
  limits: {
    maxTtfaSamples: number
    maxSources: number
    maxReconnectSamples: number
    maxTrackedClients: number
  }
}

interface SourceMutableCounters {
  attempts: number
  hits: number
  errors: number
  previewInterceptions: number
}

export interface SourceDiagnosticEventLike {
  stage: string
  sourceId?: string
  cache?: 'cold' | 'warm' | 'partial' | 'hit' | 'miss'
  durationMs?: number
  ok?: boolean
  previewIntercepted?: boolean
}

const OVERFLOW_SOURCE_ID = '__other__'

const sanitizeSourceId = (raw: string): string => {
  const trimmed = raw.trim()
  if (!trimmed) return 'unknown'
  return trimmed.slice(0, 96)
}

export const computePercentile = (sorted: readonly number[], quantile: number): number | null => {
  const n = sorted.length
  if (n === 0) return null
  if (quantile <= 0) return sorted[0]
  if (quantile >= 1) return sorted[n - 1]
  const index = Math.min(n - 1, Math.max(0, Math.ceil(n * quantile) - 1))
  return sorted[index]
}

const roundRate = (numerator: number, denominator: number): number | null => {
  if (denominator <= 0) return null
  return Math.round((numerator / denominator) * 10000) / 10000
}

export class PlaybackSloTracker {
  private readonly maxTtfaSamples: number
  private readonly maxSources: number
  private readonly maxReconnectSamples: number
  private readonly maxTrackedClients: number
  private readonly reconnectWindowMs: number
  private readonly bucketBounds: readonly number[]

  private ttfaRing: Float64Array
  private ttfaHead = 0
  private ttfaCount = 0
  private ttfaTotalSamples = 0
  private ttfaSumMs = 0
  private ttfaBucketCounts: Uint32Array

  private firstPlayAttempts = 0
  private firstPlaySucceeded = 0
  private firstPlayFailed = 0

  private cacheHits = 0
  private cacheMisses = 0

  private wsActiveConnections = 0
  private wsTotalConnections = 0
  private wsReconnects = 0
  private wsDisconnects = 0
  private reconnectTimestamps: Float64Array
  private reconnectHead = 0
  private reconnectCount = 0
  private readonly seenClients = new Set<string>()

  private readonly sources = new Map<string, SourceMutableCounters>()

  constructor(options: PlaybackSloTrackerOptions = {}) {
    this.maxTtfaSamples = Math.max(1, Math.floor(options.maxTtfaSamples ?? 1024))
    this.maxSources = Math.max(1, Math.floor(options.maxSources ?? 128))
    this.maxReconnectSamples = Math.max(1, Math.floor(options.maxReconnectSamples ?? 1024))
    this.maxTrackedClients = Math.max(1, Math.floor(options.maxTrackedClients ?? 2048))
    this.reconnectWindowMs = Math.max(1000, Math.floor(options.reconnectWindowMs ?? 60_000))

    const rawBuckets = options.ttfaBucketsMs ?? DEFAULT_TTFA_BUCKETS_MS
    this.bucketBounds = [...new Set(rawBuckets.filter((v) => Number.isFinite(v) && v > 0))].sort((a, b) => a - b)

    this.ttfaRing = new Float64Array(this.maxTtfaSamples)
    this.ttfaBucketCounts = new Uint32Array(this.bucketBounds.length)
    this.reconnectTimestamps = new Float64Array(this.maxReconnectSamples)
  }

  recordTtfa(ms: number): void {
    if (!Number.isFinite(ms)) return
    const clamped = Math.max(0, ms)

    this.ttfaRing[this.ttfaHead] = clamped
    this.ttfaHead = (this.ttfaHead + 1) % this.maxTtfaSamples
    if (this.ttfaCount < this.maxTtfaSamples) {
      this.ttfaCount++
    }

    this.ttfaTotalSamples++
    this.ttfaSumMs += clamped
    for (let i = 0; i < this.bucketBounds.length; i++) {
      if (clamped <= this.bucketBounds[i]) {
        this.ttfaBucketCounts[i]++
      }
    }
  }

  recordFirstPlay(succeeded: boolean, ttfaMs?: number): void {
    this.firstPlayAttempts++
    if (succeeded) {
      this.firstPlaySucceeded++
      if (ttfaMs !== undefined) {
        this.recordTtfa(ttfaMs)
      }
    } else {
      this.firstPlayFailed++
    }
  }

  private getOrCreateSource(rawSourceId: string): SourceMutableCounters {
    const sourceId = sanitizeSourceId(rawSourceId)
    const existing = this.sources.get(sourceId)
    if (existing) return existing

    if (this.sources.size >= this.maxSources) {
      let overflow = this.sources.get(OVERFLOW_SOURCE_ID)
      if (!overflow) {
        overflow = { attempts: 0, hits: 0, errors: 0, previewInterceptions: 0 }
        this.sources.set(OVERFLOW_SOURCE_ID, overflow)
      }
      return overflow
    }

    const created: SourceMutableCounters = {
      attempts: 0,
      hits: 0,
      errors: 0,
      previewInterceptions: 0,
    }
    this.sources.set(sourceId, created)
    return created
  }

  private ensureSourceAttemptFloor(entry: SourceMutableCounters): void {
    const outcomes = entry.hits + entry.errors + entry.previewInterceptions
    if (entry.attempts < outcomes) {
      entry.attempts = outcomes
    }
  }

  recordSourceAttempt(sourceId: string): void {
    const entry = this.getOrCreateSource(sourceId)
    entry.attempts++
  }

  recordSourceHit(sourceId: string): void {
    const entry = this.getOrCreateSource(sourceId)
    entry.hits++
    this.ensureSourceAttemptFloor(entry)
  }

  recordSourceError(sourceId: string): void {
    const entry = this.getOrCreateSource(sourceId)
    entry.errors++
    this.ensureSourceAttemptFloor(entry)
  }

  recordPreviewInterception(sourceId: string): void {
    const entry = this.getOrCreateSource(sourceId)
    entry.previewInterceptions++
    this.ensureSourceAttemptFloor(entry)
  }

  recordCacheAccess(hit: boolean): void {
    if (hit) this.cacheHits++
    else this.cacheMisses++
  }

  recordWsConnect(clientId?: string, now = Date.now()): boolean {
    this.wsActiveConnections++
    this.wsTotalConnections++

    if (!clientId) return false

    const isReconnect = this.seenClients.has(clientId)
    if (isReconnect) {
      // Refresh LRU insertion order
      this.seenClients.delete(clientId)
      this.seenClients.add(clientId)
      this.recordWsReconnect(now)
      return true
    }

    if (this.seenClients.size >= this.maxTrackedClients) {
      const oldest = this.seenClients.values().next().value
      if (oldest !== undefined) this.seenClients.delete(oldest)
    }
    this.seenClients.add(clientId)
    return false
  }

  recordWsDisconnect(_clientId?: string): void {
    this.wsDisconnects++
    this.wsActiveConnections = Math.max(0, this.wsActiveConnections - 1)
  }

  recordWsReconnect(now = Date.now()): void {
    this.wsReconnects++
    this.reconnectTimestamps[this.reconnectHead] = now
    this.reconnectHead = (this.reconnectHead + 1) % this.maxReconnectSamples
    if (this.reconnectCount < this.maxReconnectSamples) {
      this.reconnectCount++
    }
  }

  ingestDiagnosticEvent(event: SourceDiagnosticEventLike): void {
    if (event.stage === 'request' && event.sourceId) {
      this.recordSourceAttempt(event.sourceId)
      return
    }
    if (event.stage === 'winner' && event.sourceId) {
      this.recordSourceHit(event.sourceId)
      return
    }
    if (event.stage === 'error' && event.sourceId) {
      if (event.previewIntercepted) {
        this.recordPreviewInterception(event.sourceId)
      } else {
        this.recordSourceError(event.sourceId)
      }
      return
    }
    if (event.stage === 'interrupted' && event.sourceId) {
      if (event.previewIntercepted) {
        this.recordPreviewInterception(event.sourceId)
      } else {
        this.recordSourceError(event.sourceId)
      }
      return
    }
    if (event.stage === 'cache') {
      const isHit = event.cache === 'warm' || event.cache === 'partial' || event.cache === 'hit' || event.ok === true
      this.recordCacheAccess(isHit)
      return
    }
    if (event.stage === 'playback') {
      if (event.ok === true) {
        this.recordFirstPlay(true, event.durationMs)
      } else if (event.ok === false) {
        this.recordFirstPlay(false)
      }
    }
  }

  getBufferSize(): { ttfa: number; sources: number; reconnectTimestamps: number; trackedClients: number } {
    return {
      ttfa: this.ttfaCount,
      sources: this.sources.size,
      reconnectTimestamps: this.reconnectCount,
      trackedClients: this.seenClients.size,
    }
  }

  snapshot(now = Date.now()): PlaybackSloSnapshot {
    const samples: number[] = []
    for (let i = 0; i < this.ttfaCount; i++) {
      samples.push(this.ttfaRing[i])
    }
    samples.sort((a, b) => a - b)

    const p50Ms = computePercentile(samples, 0.5)
    const p95Ms = computePercentile(samples, 0.95)
    const p99Ms = computePercentile(samples, 0.99)
    const minMs = samples.length > 0 ? samples[0] : null
    const maxMs = samples.length > 0 ? samples[samples.length - 1] : null
    const avgMs =
      samples.length > 0 ? Math.round((samples.reduce((acc, v) => acc + v, 0) / samples.length) * 100) / 100 : null

    const buckets: HistogramBucket[] = this.bucketBounds.map((le, idx) => ({
      le,
      count: this.ttfaBucketCounts[idx],
    }))

    const cacheTotal = this.cacheHits + this.cacheMisses

    const cutoff = now - this.reconnectWindowMs
    let recentReconnects = 0
    for (let i = 0; i < this.reconnectCount; i++) {
      if (this.reconnectTimestamps[i] >= cutoff) {
        recentReconnects++
      }
    }
    const reconnectsPerMinute = Math.round((recentReconnects / (this.reconnectWindowMs / 60_000)) * 100) / 100

    const sources: SourceSloSnapshot[] = Array.from(this.sources.entries())
      .map(([sourceId, c]) => ({
        sourceId,
        attempts: c.attempts,
        hits: c.hits,
        errors: c.errors,
        previewInterceptions: c.previewInterceptions,
        hitRate: roundRate(c.hits, c.attempts),
        errorRate: roundRate(c.errors, c.attempts),
        previewInterceptionRate: roundRate(c.previewInterceptions, c.attempts),
      }))
      .sort((a, b) => b.attempts - a.attempts || a.sourceId.localeCompare(b.sourceId))

    return {
      ttfa: {
        samples: this.ttfaCount,
        totalSamples: this.ttfaTotalSamples,
        p50Ms,
        p95Ms,
        p99Ms,
        minMs,
        maxMs,
        avgMs,
        sumMs: Math.round(this.ttfaSumMs * 100) / 100,
        buckets,
      },
      firstPlay: {
        attempts: this.firstPlayAttempts,
        succeeded: this.firstPlaySucceeded,
        failed: this.firstPlayFailed,
        successRate: roundRate(this.firstPlaySucceeded, this.firstPlayAttempts),
      },
      cache: {
        hits: this.cacheHits,
        misses: this.cacheMisses,
        total: cacheTotal,
        hitRate: roundRate(this.cacheHits, cacheTotal),
      },
      websocket: {
        activeConnections: this.wsActiveConnections,
        totalConnections: this.wsTotalConnections,
        reconnects: this.wsReconnects,
        disconnects: this.wsDisconnects,
        reconnectRate: roundRate(this.wsReconnects, this.wsTotalConnections),
        reconnectsPerMinute,
      },
      sources,
      limits: {
        maxTtfaSamples: this.maxTtfaSamples,
        maxSources: this.maxSources,
        maxReconnectSamples: this.maxReconnectSamples,
        maxTrackedClients: this.maxTrackedClients,
      },
    }
  }

  reset(): void {
    this.ttfaRing = new Float64Array(this.maxTtfaSamples)
    this.ttfaHead = 0
    this.ttfaCount = 0
    this.ttfaTotalSamples = 0
    this.ttfaSumMs = 0
    this.ttfaBucketCounts = new Uint32Array(this.bucketBounds.length)

    this.firstPlayAttempts = 0
    this.firstPlaySucceeded = 0
    this.firstPlayFailed = 0

    this.cacheHits = 0
    this.cacheMisses = 0

    this.wsActiveConnections = 0
    this.wsTotalConnections = 0
    this.wsReconnects = 0
    this.wsDisconnects = 0
    this.reconnectTimestamps = new Float64Array(this.maxReconnectSamples)
    this.reconnectHead = 0
    this.reconnectCount = 0
    this.seenClients.clear()

    this.sources.clear()
  }
}

export const playbackSloTracker = new PlaybackSloTracker()
