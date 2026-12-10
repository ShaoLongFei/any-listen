import { mkdir, rename, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { emptySourceStats, type SourceCandidate, type SourceStats } from './sourceScore.ts'

/** Stable dimension key used for score persistence. */
export const sourceStatsKey = (source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>): string =>
  [source.extensionId, source.sourceId, source.platform ?? '', source.quality ?? ''].map((part) => encodeURIComponent(part)).join('|')

export type SourceScoreStoreData = Record<string, SourceStats>

/** Small persistence adapter; callers provide JSON load/save (SQLite or file are equivalent). */
export class SourceScoreStore {
  private readonly stats = new Map<string, SourceStats>()
  private readonly save?: (data: SourceScoreStoreData) => void | Promise<void>
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(data: SourceScoreStoreData = {}, save?: (data: SourceScoreStoreData) => void | Promise<void>) {
    this.save = save
    const defaults = emptySourceStats()
    for (const [key, value] of Object.entries(data ?? {})) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      if (Object.entries(value).some(([field, v]) => field !== 'latencySamplesMs' && (typeof v !== 'number' || !Number.isFinite(v) || v < 0))) continue
      const samples = value.latencySamplesMs
      if (samples !== undefined && (!Array.isArray(samples) || samples.some(v => !Number.isFinite(v) || v < 0))) continue
      this.stats.set(key, { ...defaults, ...value, latencySamplesMs: samples?.slice(-64) })
    }
  }

  get(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>): SourceStats {
    return { ...emptySourceStats(), ...(this.stats.get(sourceStatsKey(source)) ?? {}) }
  }

  set(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>, value: SourceStats): void {
    this.stats.set(sourceStatsKey(source), { ...emptySourceStats(), ...value, latencySamplesMs: value.latencySamplesMs?.slice(-64) })
    void this.flush().catch(() => { /* A storage failure must not interrupt playback. */ })
  }

  update(source: Pick<SourceCandidate, 'extensionId' | 'sourceId' | 'platform' | 'quality'>, update: (current: SourceStats) => SourceStats): SourceStats {
    const next = update(this.get(source))
    this.set(source, next)
    return next
  }

  entries(): Array<[string, SourceStats]> { return [...this.stats.entries()].map(([key, value]) => [key, { ...value, latencySamplesMs: value.latencySamplesMs?.slice() }]) }
  toJSON(): SourceScoreStoreData { return Object.fromEntries(this.entries()) }
  /** Serializes writes so rapid updates cannot complete out of order. The callback should atomically replace its backing record/file. */
  flush(): Promise<void> {
    const snapshot = this.toJSON()
    this.writeQueue = this.writeQueue.catch(() => {}).then(async () => { await this.save?.(snapshot) })
    return this.writeQueue
  }
}

export const createSourceScoreStore = (load: () => SourceScoreStoreData | undefined, save?: (data: SourceScoreStoreData) => void | Promise<void>) => new SourceScoreStore(load() ?? {}, save)

/** Crash-safe JSON persistence: temp file + atomic rename, with serialized writes. */
export const createFileSourceScoreStore = async (filePath: string): Promise<SourceScoreStore> => {
  let data: SourceScoreStoreData = {}
  try { data = JSON.parse(await readFile(filePath, 'utf8')) as SourceScoreStoreData } catch { /* missing/corrupt file recovers as empty */ }
  const save = async (next: SourceScoreStoreData) => {
    const temp = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(temp, JSON.stringify(next), 'utf8')
    await rename(temp, filePath)
  }
  return new SourceScoreStore(data, save)
}

let activeStore = Promise.resolve(new SourceScoreStore())
export const initSourceScores = (appDataPath: string) => {
  activeStore = createFileSourceScoreStore(join(appDataPath, 'source-scores.json'))
  return activeStore
}
export const getSourceScores = () => activeStore
