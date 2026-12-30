import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'

export type SourceStats = {
  attempts: number
  successes: number
  failures: number
  interruptions: number
  canceled: number
  /** Consecutive terminal failures/interruptions; resets to 0 on any success. */
  consecutiveFailures?: number
  /** Short-term fast-reacting health counters (30 min half-life). */
  recentAttempts?: number
  recentSuccesses?: number
  recentFailures?: number
  recentInterruptions?: number
  recentLastStatsAt?: number
  latencySamples: number
  latencyTotalMs: number
  /** Recent first-byte samples, retained for percentile scoring. */
  latencySamplesMs?: number[]
  lastAttemptAt: number
  cooldownUntil: number
  /** Timestamp used to decay long-term counters; canceled attempts do not advance it. */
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

export type SelectionMode = 'urgent' | 'background'

export type ScoreConfig = {
  /** Long-term reliability memory half-life (default 7 days so yesterday's reputation stays >90% intact). */
  halfLifeMs?: number
  /** Short-term outage sensitivity half-life (default 30 min so sudden upstream failures react quickly). */
  recentHalfLifeMs?: number
  explorationWeight?: number
  explorationSampleLimit?: number
  /** Base cooldown duration for the 1st failure (exponentially backed off on consecutive failures). */
  cooldownMs?: number
  /** Maximum cooldown cap for repeated consecutive failures (default 2 hours). */
  maxCooldownMs?: number
  latencyTargetMs?: number
  latencyPercentile?: number
}

const DEFAULT_CONFIG: Required<ScoreConfig> = {
  halfLifeMs: CONTRACT_CONSTANTS.sourceScoring.halfLifeMs,
  recentHalfLifeMs: CONTRACT_CONSTANTS.sourceScoring.recentHalfLifeMs,
  explorationWeight: CONTRACT_CONSTANTS.sourceScoring.explorationWeight,
  explorationSampleLimit: CONTRACT_CONSTANTS.sourceScoring.explorationSampleLimit,
  cooldownMs: CONTRACT_CONSTANTS.sourceScoring.baseCooldownMs,
  maxCooldownMs: CONTRACT_CONSTANTS.sourceScoring.maxCooldownMs,
  latencyTargetMs: CONTRACT_CONSTANTS.sourceScoring.latencyTargetMs,
  latencyPercentile: CONTRACT_CONSTANTS.sourceScoring.latencyPercentile,
}

/** Backoff multipliers for consecutive failures: 30s -> 2m -> 10m -> 30m -> 2h (cap). */
const BACKOFF_MULTIPLIERS = CONTRACT_CONSTANTS.sourceScoring.backoffMultipliers

export const computeBackoffCooldownMs = (consecutiveFailures: number, baseCooldownMs = DEFAULT_CONFIG.cooldownMs, maxCooldownMs = DEFAULT_CONFIG.maxCooldownMs): number => {
  const n = Math.max(1, Math.floor(consecutiveFailures))
  const multiplier = BACKOFF_MULTIPLIERS[Math.min(n - 1, BACKOFF_MULTIPLIERS.length - 1)]
  return Math.min(maxCooldownMs, baseCooldownMs * multiplier)
}

export const emptySourceStats = (): SourceStats => ({
  attempts: 0,
  successes: 0,
  failures: 0,
  interruptions: 0,
  canceled: 0,
  consecutiveFailures: 0,
  recentAttempts: 0,
  recentSuccesses: 0,
  recentFailures: 0,
  recentInterruptions: 0,
  recentLastStatsAt: 0,
  latencySamples: 0,
  latencyTotalMs: 0,
  lastAttemptAt: 0,
  cooldownUntil: 0,
  lastStatsAt: 0,
})

const decay = (ageMs: number, halfLifeMs: number) => (ageMs <= 0 ? 1 : Math.pow(0.5, ageMs / halfLifeMs))
const weightedCount = (value: number, ageMs: number, halfLifeMs: number) => value * decay(ageMs, halfLifeMs)

const percentile = (values: number[], p: number) => {
  if (!values.length) return undefined
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return undefined
  const index = (sorted.length - 1) * Math.min(1, Math.max(0, p))
  const lo = Math.floor(index), hi = Math.ceil(index)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo)
}

const scoreWindow = (
  attempts: number,
  successes: number,
  failures: number,
  interruptions: number,
  latencyScore: number,
  confidenceTarget: number
): number => {
  const successRate = (successes + 1) / (attempts + 2)
  const observed = successes + failures + interruptions
  const interruptionRate = observed ? interruptions / observed : 0
  const confidence = Math.min(1, attempts / confidenceTarget)
  return Math.max(0.001, (successRate * 0.6 + latencyScore * 0.25 + (1 - interruptionRate) * 0.15) * (0.35 + confidence * 0.65))
}

export const scoreSource = (
  stats: SourceStats | undefined,
  now = Date.now(),
  options: ScoreConfig = {},
  platformPrior?: SourceStats
): number => {
  const config = { ...DEFAULT_CONFIG, ...options }
  const current = stats ?? emptySourceStats()

  const latency =
    percentile(current.latencySamplesMs ?? [], config.latencyPercentile) ??
    (current.latencySamples ? current.latencyTotalMs / current.latencySamples : config.latencyTargetMs)
  const latencyScore = Math.exp(-Math.max(0, latency) / config.latencyTargetMs)

  // 1. Long-term slow memory (7-day half-life)
  const slowAnchor = current.lastStatsAt || current.lastAttemptAt
  const slowAgeMs = slowAnchor ? Math.max(0, now - slowAnchor) : 0
  const slowAttempts = weightedCount(current.attempts, slowAgeMs, config.halfLifeMs)
  const slowSuccesses = weightedCount(current.successes, slowAgeMs, config.halfLifeMs)
  const slowFailures = weightedCount(current.failures, slowAgeMs, config.halfLifeMs)
  const slowInterruptions = weightedCount(current.interruptions, slowAgeMs, config.halfLifeMs)
  let baseScore = scoreWindow(slowAttempts, slowSuccesses, slowFailures, slowInterruptions, latencyScore, 10)

  // 2. Short-term fast health signal (30-min half-life): reacts immediately to sudden outages
  const recentAttemptsRaw = current.recentAttempts ?? 0
  if (recentAttemptsRaw > 0 && current.recentLastStatsAt) {
    const fastAgeMs = Math.max(0, now - current.recentLastStatsAt)
    const fastAttempts = weightedCount(recentAttemptsRaw, fastAgeMs, config.recentHalfLifeMs)
    if (fastAttempts >= CONTRACT_CONSTANTS.sourceScoring.fastBlendMinAttempts) {
      const fastSuccesses = weightedCount(current.recentSuccesses ?? 0, fastAgeMs, config.recentHalfLifeMs)
      const fastFailures = weightedCount(current.recentFailures ?? 0, fastAgeMs, config.recentHalfLifeMs)
      const fastInterruptions = weightedCount(current.recentInterruptions ?? 0, fastAgeMs, config.recentHalfLifeMs)
      const fastScore = scoreWindow(fastAttempts, fastSuccesses, fastFailures, fastInterruptions, latencyScore, 3)
      // Blend up to 45% fast health weight once we have ~2 recent samples
      const fastWeight = Math.min(
        CONTRACT_CONSTANTS.sourceScoring.fastBlendMaxWeight,
        (fastAttempts / CONTRACT_CONSTANTS.sourceScoring.fastBlendFullAttempts) * CONTRACT_CONSTANTS.sourceScoring.fastBlendMaxWeight
      )
      baseScore = baseScore * (1 - fastWeight) + fastScore * fastWeight
    }
  }

  // 3. Consecutive-failure penalty: gently suppress flapping sources even right after cooldown expires
  const streak = current.consecutiveFailures ?? 0
  if (streak > 0) {
    baseScore *= Math.pow(
      CONTRACT_CONSTANTS.sourceScoring.consecutiveFailureDecay,
      Math.min(streak, CONTRACT_CONSTANTS.sourceScoring.consecutiveFailureCap)
    )
  }

  // 4. Hierarchical cross-quality platform prior for cold quality dimensions (< 3 effective samples)
  if (platformPrior && slowAttempts < 3 && platformPrior.attempts > 0) {
    const priorScore = scoreSource(platformPrior, now, options)
    const priorWeight = (1 - slowAttempts / 3) * 0.38
    baseScore = baseScore * (1 - priorWeight) + priorScore * priorWeight
  }

  return Math.max(0.001, baseScore)
}

export const isExplorationCandidate = (stats: SourceStats | undefined, now = Date.now(), options: ScoreConfig = {}): boolean => {
  const config = { ...DEFAULT_CONFIG, ...options }, current = stats ?? emptySourceStats()
  return current.attempts < config.explorationSampleLimit || !current.lastAttemptAt || now - current.lastAttemptAt > config.halfLifeMs
}

const weightedPick = <T>(items: T[], weights: number[], random: () => number): T => {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0)
  if (total <= 0) return items[Math.min(items.length - 1, Math.floor(random() * items.length))]
  let cursor = random() * total
  for (let i = 0; i < items.length; i++) {
    cursor -= Math.max(0, weights[i])
    if (cursor <= 0) return items[i]
  }
  return items[items.length - 1]
}

export interface SelectOptions extends ScoreConfig {
  mode?: SelectionMode
  priorById?: ReadonlyMap<string, SourceStats>
  /** When all candidates are in cooldown, rescue earliest-expiring ones instead of returning empty. */
  allowCooldownEscape?: boolean
}

/**
 * Select up to `limit` candidates:
 * - Filters out candidates currently in exponential-backoff cooldown (with optional all-cooldown rescue).
 * - Guarantees the #1 highest-scoring proven candidate is always included (no random drop of top source).
 * - In `background` mode, actively reserves 1 exploration seat to probe cold/stale/recovering sources.
 * - In `urgent` mode, locks in top-2 proven winners first and only explores in slot 3+ when cold/stale exists.
 */
export const selectSourceCandidates = (
  candidates: SourceCandidate[],
  statsById: ReadonlyMap<string, SourceStats>,
  now = Date.now(),
  limit = 3,
  random: () => number = Math.random,
  options: SelectOptions = {}
): ScoredSource[] => {
  const config = { ...DEFAULT_CONFIG, ...options }
  const mode: SelectionMode = options.mode ?? 'background'
  let available = candidates.filter((c) => (statsById.get(c.id)?.cooldownUntil ?? 0) <= now)

  // Graceful all-cooldown escape: if every source is cooled down (e.g. brief local ISP drop),
  // probe the earliest-expiring candidates rather than hard-failing playback.
  if (!available.length && options.allowCooldownEscape && candidates.length > 0) {
    available = [...candidates]
      .sort((a, b) => (statsById.get(a.id)?.cooldownUntil ?? 0) - (statsById.get(b.id)?.cooldownUntil ?? 0))
      .slice(0, Math.max(1, Math.min(limit, candidates.length)))
  }

  const selected: ScoredSource[] = []
  const remaining = [...available]
  if (!remaining.length || limit <= 0) return selected

  const score = (c: SourceCandidate) => scoreSource(statsById.get(c.id), now, config, options.priorById?.get(c.id))
  const scoreMap = new Map(remaining.map((c) => [c.id, score(c)]))
  const getScore = (c: SourceCandidate) => scoreMap.get(c.id) ?? 0.001

  // Identify exploratory pool: cold/stale plus a rotated lowest-scoring candidate
  const ascRanked = [...remaining].sort((a, b) => getScore(a) - getScore(b))
  const coldOrStale = new Set(ascRanked.filter((c) => isExplorationCandidate(statsById.get(c.id), now, config)).map((c) => c.id))
  const exploratory = new Set(coldOrStale)
  const lowest = ascRanked.filter((c) => getScore(c) <= getScore(ascRanked[0]) + 1e-9)
  exploratory.add(lowest[Math.min(lowest.length - 1, Math.floor(random() * lowest.length))].id)

  const take = (winner: SourceCandidate, explore: boolean) => {
    const idx = remaining.findIndex((c) => c.id === winner.id)
    if (idx >= 0) remaining.splice(idx, 1)
    selected.push({ ...winner, score: getScore(winner), exploration: explore })
  }

  const chooseWeighted = (pool: SourceCandidate[], explore: boolean) => {
    if (!pool.length) return false
    const winner = weightedPick(
      pool,
      pool.map((c) => (explore ? config.explorationWeight + 1 / (1 + (statsById.get(c.id)?.attempts ?? 0)) : getScore(c))),
      random
    )
    take(winner, explore)
    return true
  }

  // 1. Always lock in the #1 highest-scoring proven candidate deterministically
  const descRanked = [...remaining].sort((a, b) => getScore(b) - getScore(a))
  const provenDesc = descRanked.filter((c) => !coldOrStale.has(c.id))
  if (provenDesc.length > 0 && selected.length < limit) {
    take(provenDesc[0], false)
  }

  // 2. In urgent mode, also lock in #2 proven winner before considering exploration
  if (mode === 'urgent' && provenDesc.length > 1 && selected.length < limit) {
    const second = remaining.find((c) => c.id === provenDesc[1].id)
    if (second) take(second, false)
  }

  // 3. Reserve 1 exploration seat:
  //    - background: always explore if any candidate remains
  //    - urgent: explore only if a cold/stale candidate exists and we still have a slot left
  if (selected.length < limit && remaining.length) {
    const explorePool =
      mode === 'urgent'
        ? remaining.filter((c) => coldOrStale.has(c.id))
        : remaining.filter((c) => exploratory.has(c.id))
    chooseWeighted(explorePool, true)
  }

  // 4. Fill remaining slots by score-weighted sampling (favoring proven, then any remaining)
  while (selected.length < limit && remaining.length) {
    chooseWeighted(remaining.filter((c) => !exploratory.has(c.id)), false) || chooseWeighted(remaining, false)
  }

  return selected
}

export const recordSourceAttempt = (
  previous: SourceStats | undefined,
  result: 'success' | 'failure' | 'interrupted' | 'canceled',
  now = Date.now(),
  firstByteMs?: number,
  options: ScoreConfig = {}
): SourceStats => {
  const config = { ...DEFAULT_CONFIG, ...options }
  const base = { ...emptySourceStats(), ...(previous ?? {}) }

  // Materialize elapsed slow & fast decay before adding a new effective observation.
  if (result !== 'canceled') {
    if (base.lastStatsAt) {
      const slowFactor = decay(Math.max(0, now - base.lastStatsAt), config.halfLifeMs)
      base.attempts *= slowFactor
      base.successes *= slowFactor
      base.failures *= slowFactor
      base.interruptions *= slowFactor
    }
    if (base.recentLastStatsAt) {
      const fastFactor = decay(Math.max(0, now - base.recentLastStatsAt), config.recentHalfLifeMs)
      base.recentAttempts = (base.recentAttempts ?? 0) * fastFactor
      base.recentSuccesses = (base.recentSuccesses ?? 0) * fastFactor
      base.recentFailures = (base.recentFailures ?? 0) * fastFactor
      base.recentInterruptions = (base.recentInterruptions ?? 0) * fastFactor
    }
  }

  const next: SourceStats = {
    ...base,
    attempts: base.attempts + (result === 'canceled' ? 0 : 1),
    recentAttempts: (base.recentAttempts ?? 0) + (result === 'canceled' ? 0 : 1),
    lastAttemptAt: now,
  }

  if (result !== 'canceled') {
    next.lastStatsAt = now
    next.recentLastStatsAt = now
  }
  if (result === 'success') {
    next.successes++
    next.recentSuccesses = (next.recentSuccesses ?? 0) + 1
    next.consecutiveFailures = 0
    next.cooldownUntil = 0
  }
  if (result === 'failure') {
    next.failures++
    next.recentFailures = (next.recentFailures ?? 0) + 1
    next.consecutiveFailures = (base.consecutiveFailures ?? 0) + 1
    next.cooldownUntil = now + computeBackoffCooldownMs(next.consecutiveFailures, config.cooldownMs, config.maxCooldownMs)
  }
  if (result === 'interrupted') {
    next.interruptions++
    next.recentInterruptions = (next.recentInterruptions ?? 0) + 1
    next.consecutiveFailures = (base.consecutiveFailures ?? 0) + 1
    next.cooldownUntil = now + computeBackoffCooldownMs(next.consecutiveFailures, config.cooldownMs, config.maxCooldownMs)
  }
  if (result === 'canceled') {
    next.canceled++
  }

  if (firstByteMs != null && Number.isFinite(firstByteMs) && firstByteMs >= 0) {
    next.latencySamples++
    next.latencyTotalMs += firstByteMs
    next.latencySamplesMs = [...(next.latencySamplesMs ?? []), firstByteMs].slice(-64)
  }

  return next
}
