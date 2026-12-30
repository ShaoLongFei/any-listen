import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  computeBackoffCooldownMs,
  emptySourceStats,
  recordSourceAttempt,
  scoreSource,
  selectSourceCandidates,
} from './sourceScore.ts'
import { SourceScoreStore, createFileSourceScoreStore, sourceStatsKey } from './sourceScoreStore.ts'

test('decayed percentile and cancellation semantics', () => {
  let stats = recordSourceAttempt(undefined, 'success', 0, 100)
  stats = recordSourceAttempt(stats, 'success', 0, 900)
  const fresh = scoreSource(stats, 0)
  const decayed = scoreSource(stats, 6 * 60 * 60 * 1000)
  assert.ok(fresh > 0 && decayed > 0)
  const canceled = recordSourceAttempt(stats, 'canceled', 100)
  assert.equal(canceled.attempts, stats.attempts)
  assert.equal(canceled.successes, stats.successes)
})

test('exploration seat includes low score and cooldown filters', () => {
  const candidates = ['a', 'b', 'c'].map((id) => ({ id, extensionId: 'ext', sourceId: id }))
  const stats = new Map(candidates.map((c) => [c.id, emptySourceStats()]))
  stats.get('a')!.attempts = 20; stats.get('a')!.successes = 20; stats.get('a')!.lastAttemptAt = 1
  stats.get('b')!.cooldownUntil = 100
  const selected = selectSourceCandidates(candidates, stats, 10, 3, () => 0)
  assert.equal(selected.length, 2)
  assert.ok(selected.some((s) => s.exploration))
  assert.notEqual(selected.find((s) => s.exploration)?.id, 'b')
})

test('equivalent dimension-key persistence round trips', async () => {
  const data: Record<string, any> = {}
  const source = { extensionId: 'e', sourceId: 's', platform: 'p', quality: 'q' }
  const store = new SourceScoreStore({}, (next) => {
    Object.assign(data, next)
  })
  store.set(source, recordSourceAttempt(undefined, 'failure', 1))
  await store.flush()
  const restored = new SourceScoreStore(data)
  assert.equal(restored.get(source).failures, 1)
  assert.equal(sourceStatsKey(source), 'e|s|p|q')
})

test('new observation decays old accumulator over 7-day slow half-life and cancellation is score-neutral', () => {
  let stats = emptySourceStats()
  stats = { ...stats, attempts: 100, successes: 100, lastAttemptAt: 0, lastStatsAt: 1 }
  const oldScore = scoreSource(stats, 1)
  // After 24h (next day listening), >85% of yesterday's score is still retained
  const nextDay = recordSourceAttempt(stats, 'success', 1 + 24 * 60 * 60 * 1000)
  assert.ok(nextDay.successes > 88, `expected >88 retained after 24h, got ${nextDay.successes}`)
  // After 14 days (2 half-lives), old counts decay below 50%
  const failed = recordSourceAttempt(stats, 'failure', 1 + 14 * 24 * 60 * 60 * 1000)
  assert.ok(failed.successes < 50, `expected decay over 14d, got ${failed.successes}`)
  const beforeCancel = scoreSource(failed, 1 + 14 * 24 * 60 * 60 * 1000)
  const afterCancel = scoreSource(recordSourceAttempt(failed, 'canceled', 1 + 14 * 24 * 60 * 60 * 1000), 1 + 14 * 24 * 60 * 60 * 1000)
  assert.equal(afterCancel, beforeCancel)
  assert.ok(oldScore > 0)
})

test('consecutive failures apply exponential backoff cooldown and reset on success', () => {
  assert.equal(computeBackoffCooldownMs(1), 30_000)
  assert.equal(computeBackoffCooldownMs(2), 120_000)
  assert.equal(computeBackoffCooldownMs(3), 600_000)
  assert.equal(computeBackoffCooldownMs(4), 1_800_000)
  assert.equal(computeBackoffCooldownMs(5), 7_200_000)
  assert.equal(computeBackoffCooldownMs(9), 7_200_000)

  let s = recordSourceAttempt(undefined, 'failure', 1000)
  assert.equal(s.consecutiveFailures, 1)
  assert.equal(s.cooldownUntil, 1000 + 30_000)
  s = recordSourceAttempt(s, 'failure', 40_000)
  assert.equal(s.consecutiveFailures, 2)
  assert.equal(s.cooldownUntil, 40_000 + 120_000)
  s = recordSourceAttempt(s, 'success', 200_000, 120)
  assert.equal(s.consecutiveFailures, 0)
  assert.equal(s.cooldownUntil, 0)
})

test('short-term health drops quickly on sudden failures, platform prior boosts cold quality, and urgent locks top winners with cooldown escape', () => {
  const now = 10_000_000
  let reliable = emptySourceStats()
  for (let i = 0; i < 20; i++) reliable = recordSourceAttempt(reliable, 'success', now - 60_000 + i * 100, 150)
  const healthyScore = scoreSource(reliable, now)
  const suddenOutage = recordSourceAttempt(recordSourceAttempt(reliable, 'failure', now), 'failure', now + 100)
  assert.ok(scoreSource(suddenOutage, now + 100) < healthyScore * 0.6, 'sudden outage should noticeably suppress score')

  // Cross-quality platform prior helps cold flac dimension inherit proven 320k script reputation
  const store = new SourceScoreStore()
  const base = { extensionId: 'ext', sourceId: 'good-script', platform: 'kg', quality: '320k' }
  store.set(base, reliable)
  const prior = store.getPlatformPrior({ ...base, quality: 'flac' })
  assert.ok(prior && prior.successes >= 15)
  assert.ok(scoreSource(undefined, now, {}, prior) > scoreSource(undefined, now))

  // Urgent mode deterministically locks #1 and #2 proven winners and rescues when all are in cooldown
  const cands = ['best', 'second', 'weak', 'cold'].map((id) => ({ id, extensionId: 'ext', sourceId: id }))
  const stats = new Map(cands.map((c) => [c.id, emptySourceStats()]))
  stats.set('best', reliable)
  stats.set('second', { ...reliable, latencySamplesMs: [800] })
  stats.set('weak', { ...emptySourceStats(), attempts: 15, successes: 2, failures: 13, lastAttemptAt: now, lastStatsAt: now })
  const urgentPicked = selectSourceCandidates(cands, stats, now, 3, () => 0.99, { mode: 'urgent' })
  assert.equal(urgentPicked[0].id, 'best')
  assert.equal(urgentPicked[1].id, 'second')

  // All-cooldown escape rescues earliest-expiring candidate in urgent mode
  for (const [id, st] of stats.entries()) {
    st.cooldownUntil = now + (id === 'second' ? 5_000 : 60_000)
  }
  const rescued = selectSourceCandidates(cands, stats, now, 1, () => 0.5, { mode: 'urgent', allowCooldownEscape: true })
  assert.equal(rescued.length, 1)
  assert.equal(rescued[0].id, 'second')
})

test('file store reopens, recovers corruption, and serializes writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'source-score-'))
  const path = join(dir, 'scores.json')
  const source = { extensionId: 'e', sourceId: 's' }
  const store = await createFileSourceScoreStore(path)
  store.set(source, recordSourceAttempt(undefined, 'success', 1))
  await store.flush()
  const reopened = await createFileSourceScoreStore(path)
  assert.equal(reopened.get(source).successes, 1)
  await writeFile(path, '{broken')
  const recovered = await createFileSourceScoreStore(path)
  assert.equal(recovered.get(source).attempts, 0)
  const writes: number[] = []
  const queued = new SourceScoreStore({}, async (data) => { await new Promise((r) => setTimeout(r, data[sourceStatsKey(source)]?.successes === 1 ? 20 : 1)); writes.push(data[sourceStatsKey(source)]?.successes ?? 0) })
  queued.set(source, recordSourceAttempt(undefined, 'success', 1))
  queued.set(source, recordSourceAttempt(recordSourceAttempt(undefined, 'success', 1), 'success', 2))
  await queued.flush()
  assert.equal(writes[0], 1)
  assert.ok(writes.at(-1)! > 1.9)
  await readFile(path, 'utf8')
})

test('invalid data in one persisted dimension does not disable the remaining source pool', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'score-invalid-'))
  const path = join(dir, 'scores.json')
  const source = { extensionId: 'ext', sourceId: 'valid', platform: 'kw', quality: '128k' }
  const stats = recordSourceAttempt(undefined, 'success', 100, 10)
  await writeFile(path, JSON.stringify({ corrupt: null, [sourceStatsKey(source)]: stats }))
  const store = await createFileSourceScoreStore(path)
  assert.equal(store.get(source).successes, stats.successes)
  assert.equal(store.entries().some(([key]) => key === 'corrupt'), false)
})
