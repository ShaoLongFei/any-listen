export type SourceTraceStage = 'request' | 'winner' | 'loser' | 'cache' | 'first-byte' | 'audio' | 'error' | 'interrupted' | 'playback'

export type SourceTraceEvent = {
  traceId: string
  at: number
  stage: SourceTraceStage
  sourceId?: string
  extensionId?: string
  host?: string
  cache?: 'cold' | 'warm' | 'partial' | 'hit' | 'miss'
  predicted?: boolean
  durationMs?: number
  ok?: boolean
  previewIntercepted?: boolean
  details?: Record<string, string | number | boolean>
}

export type SourceDiagnosticSnapshot = {
  events: SourceTraceEvent[]
  sourceAttempts: Record<string, number>
  sourceWinners: Record<string, number>
  cache: { hits: number; misses: number; requests: number }
  firstByte: { samples: number; totalMs: number; p50Ms?: number; p95Ms?: number }
}

const scrubHost = (host: string): string => {
  try {
    const parsed = new URL(host.includes('://') ? host : `https://${host}`)
    if (parsed.hostname.includes(':')) return '<ip>'
    return parsed.hostname.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
  } catch { return '<invalid>' }
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.round((sorted.length - 1) * p))]
}

/** In-memory, bounded diagnostics collector safe to expose to administrators. */
export class SourceDiagnostics {
  private readonly events: SourceTraceEvent[] = []
  private readonly limit: number
  private readonly attempts = new Map<string, number>()
  private readonly winners = new Map<string, number>()
  private cold = 0
  private partial = 0
  private warm = 0
  private predicted = 0
  private interruptions = 0
  private cacheHits = 0
  private cacheMisses = 0
  private readonly firstBytes: number[] = []
  private readonly listeners = new Set<(event: SourceTraceEvent) => void>()
  constructor(limit = 1000) { this.limit = Math.max(1, limit) }
  subscribe(listener: (event: SourceTraceEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  record(event: SourceTraceEvent): void {
    const safe: SourceTraceEvent = { ...event, host: event.host ? scrubHost(event.host) : undefined, details: undefined }
    this.events.push(safe)
    if (this.events.length > this.limit) this.events.splice(0, this.events.length - this.limit)
    if (safe.sourceId && safe.stage === 'request') this.attempts.set(safe.sourceId, (this.attempts.get(safe.sourceId) ?? 0) + 1)
    if (safe.sourceId && safe.stage === 'winner') this.winners.set(safe.sourceId, (this.winners.get(safe.sourceId) ?? 0) + 1)
    if (safe.stage === 'interrupted') this.interruptions++
    if (safe.stage === 'cache') {
      if (safe.cache === 'cold' || safe.cache === 'partial' || safe.cache === 'warm') this[safe.cache]++
      if (safe.predicted) this.predicted++
    }
    if (safe.cache === 'hit' || safe.stage === 'cache' && safe.ok) this.cacheHits++
    if (safe.cache === 'miss' || safe.stage === 'cache' && safe.ok === false) this.cacheMisses++
    if (safe.stage === 'first-byte' && safe.durationMs != null && Number.isFinite(safe.durationMs)) {
      this.firstBytes.push(Math.max(0, safe.durationMs))
      if (this.firstBytes.length > this.limit) this.firstBytes.shift()
    }
    for (const listener of this.listeners) {
      try {
        listener(safe)
      } catch {
        // Never break diagnostics recording due to an observer callback.
      }
    }
  }
  snapshot(): SourceDiagnosticSnapshot {
    const attempts = Object.fromEntries(this.attempts), winners = Object.fromEntries(this.winners)
    return { events: this.events.map((e) => ({ ...e, details: e.details ? { ...e.details } : undefined })), sourceAttempts: attempts, sourceWinners: winners, cache: { hits: this.cacheHits, misses: this.cacheMisses, requests: this.cacheHits + this.cacheMisses }, firstByte: { samples: this.firstBytes.length, totalMs: this.firstBytes.reduce((a, b) => a + b, 0), p50Ms: percentile(this.firstBytes, 0.5), p95Ms: percentile(this.firstBytes, 0.95) } }
  }
  summary() {
    const { cache, firstByte } = this.snapshot()
    const sources = Array.from(this.attempts, ([id, attempts], index) => ({
      sourceId: `source-${index + 1}`,
      attempts,
      winners: this.winners.get(id) ?? 0,
    }))
    return { sources, cache: { ...cache, cold: this.cold, partial: this.partial, warm: this.warm, predicted: this.predicted }, firstByte, interruptions: this.interruptions }
  }
  reset(): void { this.events.length = 0; this.attempts.clear(); this.winners.clear(); this.interruptions = this.cold = this.partial = this.warm = this.predicted = this.cacheHits = 0; this.cacheMisses = 0; this.firstBytes.length = 0 }
}

export const createTraceId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export const sourceDiagnostics = new SourceDiagnostics()
