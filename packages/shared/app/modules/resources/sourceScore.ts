export type SourceStats = {
  attempts: number
  successes: number
  failures: number
  interruptions: number
  canceled: number
  latencySamples: number
  latencyTotalMs: number
  /** Recent first-byte samples, retained for percentile scoring. */
  latencySamplesMs?: number[]
  lastAttemptAt: number
  cooldownUntil: number
  /** Timestamp used to decay counters; canceled attempts do not advance it. */
  lastStatsAt?: number
}

export type SourceCandidate = {
  id: string
  extensionId: string
  sourceId: string
  platform?: string
  quality?: string
}

export type ScoredSource = SourceCandidate & { score: number; exploration: boolean }

export type ScoreConfig = {
  halfLifeMs?: number
  explorationWeight?: number
  explorationSampleLimit?: number
  cooldownMs?: number
  latencyTargetMs?: number
  latencyPercentile?: number
}

const DEFAULT_CONFIG: Required<ScoreConfig> = {
  halfLifeMs: 6 * 60 * 60 * 1000,
  explorationWeight: 0.18,
  explorationSampleLimit: 3,
  cooldownMs: 30 * 1000,
  latencyTargetMs: 5000,
  latencyPercentile: 0.9,
}

export const emptySourceStats = (): SourceStats => ({ attempts: 0, successes: 0, failures: 0, interruptions: 0, canceled: 0, latencySamples: 0, latencyTotalMs: 0, lastAttemptAt: 0, cooldownUntil: 0, lastStatsAt: 0 })
const decay = (ageMs: number, halfLifeMs: number) => ageMs <= 0 ? 1 : Math.pow(0.5, ageMs / halfLifeMs)
const weightedCount = (value: number, ageMs: number, halfLifeMs: number) => value * decay(ageMs, halfLifeMs)

const percentile = (values: number[], p: number) => {
  if (!values.length) return undefined
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return undefined
  const index = (sorted.length - 1) * Math.min(1, Math.max(0, p))
  const lo = Math.floor(index), hi = Math.ceil(index)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo)
}

export const scoreSource = (stats: SourceStats | undefined, now = Date.now(), options: ScoreConfig = {}): number => {
  const config = { ...DEFAULT_CONFIG, ...options }, current = stats ?? emptySourceStats()
  const ageMs = (current.lastStatsAt ?? current.lastAttemptAt) ? Math.max(0, now - (current.lastStatsAt ?? current.lastAttemptAt)) : 0
  const attempts = weightedCount(current.attempts, ageMs, config.halfLifeMs)
  const successes = weightedCount(current.successes, ageMs, config.halfLifeMs)
  const failures = weightedCount(current.failures, ageMs, config.halfLifeMs)
  const interruptions = weightedCount(current.interruptions, ageMs, config.halfLifeMs)
  const successRate = (successes + 1) / (attempts + 2)
  const observed = successes + failures + interruptions
  const interruptionRate = observed ? interruptions / observed : 0
  const latency = percentile(current.latencySamplesMs ?? [], config.latencyPercentile) ?? (current.latencySamples ? current.latencyTotalMs / current.latencySamples : config.latencyTargetMs)
  const latencyScore = Math.exp(-Math.max(0, latency) / config.latencyTargetMs)
  const confidence = Math.min(1, attempts / 10)
  return Math.max(0.001, (successRate * 0.6 + latencyScore * 0.25 + (1 - interruptionRate) * 0.15) * (0.35 + confidence * 0.65))
}

export const isExplorationCandidate = (stats: SourceStats | undefined, now = Date.now(), options: ScoreConfig = {}): boolean => {
  const config = { ...DEFAULT_CONFIG, ...options }, current = stats ?? emptySourceStats()
  return current.attempts < config.explorationSampleLimit || !current.lastAttemptAt || now - current.lastAttemptAt > config.halfLifeMs
}

const weightedPick = <T>(items: T[], weights: number[], random: () => number): T => {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0)
  if (total <= 0) return items[Math.min(items.length - 1, Math.floor(random() * items.length))]
  let cursor = random() * total
  for (let i = 0; i < items.length; i++) { cursor -= Math.max(0, weights[i]); if (cursor <= 0) return items[i] }
  return items[items.length - 1]
}

/** Select up to limit, always reserving an exploration seat when candidates exist. */
export const selectSourceCandidates = (candidates: SourceCandidate[], statsById: ReadonlyMap<string, SourceStats>, now = Date.now(), limit = 3, random: () => number = Math.random, options: ScoreConfig = {}): ScoredSource[] => {
  const config = { ...DEFAULT_CONFIG, ...options }
  const available = candidates.filter(c => (statsById.get(c.id)?.cooldownUntil ?? 0) <= now)
  const selected: ScoredSource[] = [], remaining = [...available]
  if (!remaining.length || limit <= 0) return selected
  const score = (c: SourceCandidate) => scoreSource(statsById.get(c.id), now, config)
  // Exploration is cold/stale plus the lowest-scoring candidate, ensuring low-score discovery.
  const ranked = [...remaining].sort((a, b) => score(a) - score(b))
  const exploratory = new Set(ranked.filter(c => isExplorationCandidate(statsById.get(c.id), now, config)).map(c => c.id))
  // Rotate among tied/low-score candidates using randomness rather than a fixed worst source.
  const lowest = ranked.filter(c => score(c) <= score(ranked[0]) + 1e-9)
  exploratory.add(lowest[Math.min(lowest.length - 1, Math.floor(random() * lowest.length))].id)
  const choose = (pool: SourceCandidate[], explore: boolean) => {
    if (!pool.length) return false
    const winner = weightedPick(pool, pool.map(c => explore ? config.explorationWeight + 1 / (1 + (statsById.get(c.id)?.attempts ?? 0)) : score(c)), random)
    remaining.splice(remaining.findIndex(c => c.id === winner.id), 1)
    selected.push({ ...winner, score: score(winner), exploration: explore })
    return true
  }
  choose(remaining.filter(c => exploratory.has(c.id)), true)
  while (selected.length < limit && remaining.length) choose(remaining.filter(c => !exploratory.has(c.id)), false) || choose(remaining, false)
  return selected
}

export const recordSourceAttempt = (previous: SourceStats | undefined, result: 'success' | 'failure' | 'interrupted' | 'canceled', now = Date.now(), firstByteMs?: number, options: ScoreConfig = {}): SourceStats => {
  const base = { ...(previous ?? emptySourceStats()) }
  // Materialize elapsed decay before adding a new effective observation. This prevents
  // an old accumulator from becoming fresh merely because lastStatsAt moved forward.
  if (result !== 'canceled' && base.lastStatsAt) {
    const factor = decay(Math.max(0, now - base.lastStatsAt), options.halfLifeMs ?? DEFAULT_CONFIG.halfLifeMs)
    base.attempts *= factor
    base.successes *= factor
    base.failures *= factor
    base.interruptions *= factor
  }
  const next: SourceStats = { ...base, attempts: base.attempts + (result === 'canceled' ? 0 : 1), lastAttemptAt: now }
  if (result !== 'canceled') next.lastStatsAt = now
  if (result === 'success') next.successes++
  if (result === 'failure') next.failures++
  if (result === 'interrupted') next.interruptions++
  if (result === 'canceled') next.canceled++
  if (firstByteMs != null && Number.isFinite(firstByteMs) && firstByteMs >= 0) {
    next.latencySamples++; next.latencyTotalMs += firstByteMs
    next.latencySamplesMs = [...(next.latencySamplesMs ?? []), firstByteMs].slice(-64)
  }
  if (result === 'failure' || result === 'interrupted') next.cooldownUntil = now + (options.cooldownMs ?? DEFAULT_CONFIG.cooldownMs)
  else if (result === 'success') next.cooldownUntil = 0
  return next
}
