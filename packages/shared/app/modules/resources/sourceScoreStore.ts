import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { writeJsonAtomic } from '@koda/nodejs/atomicJson'

import { parsePersistedSourceScores } from '../../utils/boundarySchemas.ts'
import type { SourceScoreRow } from '../worker/dbService/modules/cache_stores'
import { emptySourceStats, type SourceCandidate, type SourceStats } from './sourceScore.ts'

/** Stable dimension key used for score persistence. */
export const sourceStatsKey = (
  source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>
): string =>
  [source.extensionId, source.sourceId, source.platform ?? '', source.quality ?? '']
    .map((part) => encodeURIComponent(part))
    .join('|')

export type SourceScoreStoreData = Record<string, SourceStats>

export interface SourceScoreDbAdapter {
  loadAll: () => Promise<SourceScoreRow[]> | SourceScoreRow[]
  upsert: (row: SourceScoreRow) => Promise<void> | void
  replaceAll?: (rows: SourceScoreRow[]) => Promise<void> | void
}

const rowToSourceStats = (row: SourceScoreRow): SourceStats => {
  let latencySamplesMs: number[] = []
  try {
    const parsed = JSON.parse(row.latency_samples_json) as unknown
    if (Array.isArray(parsed)) {
      latencySamplesMs = parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).slice(-64)
    }
  } catch {
    latencySamplesMs = []
  }
  return {
    ...emptySourceStats(),
    attempts: row.attempts,
    successes: row.successes,
    failures: row.failures,
    interruptions: row.interruptions,
    canceled: row.canceled,
    consecutiveFailures: row.consecutive_failures,
    recentAttempts: row.recent_attempts,
    recentSuccesses: row.recent_successes,
    recentFailures: row.recent_failures,
    recentInterruptions: row.recent_interruptions,
    recentLastStatsAt: row.recent_last_stats_at,
    latencySamples: row.latency_samples,
    latencyTotalMs: row.latency_total_ms,
    latencySamplesMs,
    lastAttemptAt: row.last_attempt_at,
    lastStatsAt: row.last_stats_at,
    cooldownUntil: row.cooldown_until,
  }
}

const sourceStatsToRow = (scoreKey: string, stats: SourceStats, now = Date.now()): SourceScoreRow => ({
  score_key: scoreKey,
  attempts: stats.attempts ?? 0,
  successes: stats.successes ?? 0,
  failures: stats.failures ?? 0,
  interruptions: stats.interruptions ?? 0,
  canceled: stats.canceled ?? 0,
  consecutive_failures: stats.consecutiveFailures ?? 0,
  recent_attempts: stats.recentAttempts ?? 0,
  recent_successes: stats.recentSuccesses ?? 0,
  recent_failures: stats.recentFailures ?? 0,
  recent_interruptions: stats.recentInterruptions ?? 0,
  recent_last_stats_at: stats.recentLastStatsAt ?? 0,
  latency_samples: stats.latencySamples ?? 0,
  latency_total_ms: stats.latencyTotalMs ?? 0,
  latency_samples_json: JSON.stringify((stats.latencySamplesMs ?? []).slice(-64)),
  last_attempt_at: stats.lastAttemptAt ?? 0,
  last_stats_at: stats.lastStatsAt ?? 0,
  cooldown_until: stats.cooldownUntil ?? 0,
  updated_at: now,
})

/** Persistence adapter supporting incremental SQLite `cache.db` upserts or snapshot callbacks. */
export class SourceScoreStore {
  private readonly stats = new Map<string, SourceStats>()
  private readonly save?: (data: SourceScoreStoreData) => void | Promise<void>
  private readonly upsertEntry?: (scoreKey: string, stats: SourceStats) => void | Promise<void>
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(
    data: SourceScoreStoreData = {},
    save?: (data: SourceScoreStoreData) => void | Promise<void>,
    upsertEntry?: (scoreKey: string, stats: SourceStats) => void | Promise<void>
  ) {
    this.save = save
    this.upsertEntry = upsertEntry
    const defaults = emptySourceStats()
    const parsed = parsePersistedSourceScores(data)
    if (!parsed.ok) return
    for (const [key, value] of Object.entries(parsed.value.entries)) {
      this.stats.set(key, { ...defaults, ...value, latencySamplesMs: value.latencySamplesMs?.slice(-64) })
    }
  }

  get(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>): SourceStats {
    return { ...emptySourceStats(), ...(this.stats.get(sourceStatsKey(source)) ?? {}) }
  }

  /** Aggregate sibling-quality stats on the same (extensionId, sourceId, platform) as a cold-start prior. */
  getPlatformPrior(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>): SourceStats | undefined {
    const prefix =
      [source.extensionId, source.sourceId, source.platform ?? ''].map((part) => encodeURIComponent(part)).join('|') + '|'
    const selfKey = sourceStatsKey(source)
    const agg = emptySourceStats()
    let found = false
    for (const [key, value] of this.stats.entries()) {
      if (key === selfKey || !key.startsWith(prefix)) continue
      if (value.attempts <= 0) continue
      found = true
      agg.attempts += value.attempts
      agg.successes += value.successes
      agg.failures += value.failures
      agg.interruptions += value.interruptions
      agg.latencySamples += value.latencySamples
      agg.latencyTotalMs += value.latencyTotalMs
      if (value.lastAttemptAt > agg.lastAttemptAt) agg.lastAttemptAt = value.lastAttemptAt
      if ((value.lastStatsAt ?? 0) > (agg.lastStatsAt ?? 0)) agg.lastStatsAt = value.lastStatsAt
    }
    return found ? agg : undefined
  }

  set(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>, value: SourceStats): void {
    const key = sourceStatsKey(source)
    const normalized: SourceStats = {
      ...emptySourceStats(),
      ...value,
      latencySamplesMs: value.latencySamplesMs?.slice(-64),
    }
    this.stats.set(key, normalized)
    if (this.upsertEntry) {
      this.writeQueue = this.writeQueue
        .catch(() => {})
        .then(async () => {
          await this.upsertEntry?.(key, normalized)
        })
      void this.writeQueue.catch(() => {
        /* A storage failure must not interrupt playback. */
      })
      return
    }
    void this.flush().catch(() => {
      /* A storage failure must not interrupt playback. */
    })
  }

  update(
    source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>,
    update: (current: SourceStats) => SourceStats
  ): SourceStats {
    const next = update(this.get(source))
    this.set(source, next)
    return next
  }

  entries(): Array<[string, SourceStats]> {
    return [...this.stats.entries()].map(([key, value]) => [key, { ...value, latencySamplesMs: value.latencySamplesMs?.slice() }])
  }

  toJSON(): SourceScoreStoreData {
    return Object.fromEntries(this.entries())
  }

  flush(): Promise<void> {
    if (!this.save) return this.writeQueue
    const snapshot = this.toJSON()
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        await this.save?.(snapshot)
      })
    return this.writeQueue
  }
}

export const createSourceScoreStore = (
  load: () => SourceScoreStoreData | undefined,
  save?: (data: SourceScoreStoreData) => void | Promise<void>
) => new SourceScoreStore(load() ?? {}, save)

/** SQLite `cache.db`-backed source score store (incremental O(1) upserts, no JSON file). */
export const createDbSourceScoreStore = async (db: SourceScoreDbAdapter): Promise<SourceScoreStore> => {
  const data: SourceScoreStoreData = {}
  try {
    const rows = await Promise.resolve(db.loadAll())
    for (const row of rows) {
      data[row.score_key] = rowToSourceStats(row)
    }
  } catch {
    // Recover cleanly as empty if cache.db is fresh.
  }
  return new SourceScoreStore(
    data,
    db.replaceAll
      ? async (snapshot) => {
          const now = Date.now()
          const rows = Object.entries(snapshot).map(([key, stats]) => sourceStatsToRow(key, stats, now))
          await db.replaceAll?.(rows)
        }
      : undefined,
    async (scoreKey, stats) => {
      await db.upsert(sourceStatsToRow(scoreKey, stats, Date.now()))
    }
  )
}

/** Crash-safe JSON persistence fallback for standalone unit tests without SQLite. */
export const createFileSourceScoreStore = async (filePath: string): Promise<SourceScoreStore> => {
  let data: SourceScoreStoreData = {}
  try {
    data = JSON.parse(await readFile(filePath, 'utf8')) as SourceScoreStoreData
  } catch {
    /* missing/corrupt file recovers as empty */
  }
  return new SourceScoreStore(data, (next) => writeJsonAtomic(filePath, next))
}

let activeStore = Promise.resolve(new SourceScoreStore())

export const initSourceScores = (appDataPath: string, db?: SourceScoreDbAdapter) => {
  activeStore = db
    ? createDbSourceScoreStore(db)
    : createFileSourceScoreStore(join(appDataPath, 'source-scores.json'))
  return activeStore
}

export const getSourceScores = () => activeStore
