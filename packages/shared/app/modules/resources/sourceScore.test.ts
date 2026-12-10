import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySourceStats, recordSourceAttempt, scoreSource, selectSourceCandidates } from './sourceScore.ts'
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
  const store = new SourceScoreStore({}, (next) => Object.assign(data, next))
  store.set(source, recordSourceAttempt(undefined, 'failure', 1))
  await store.flush()
  const restored = new SourceScoreStore(data)
  assert.equal(restored.get(source).failures, 1)
  assert.equal(sourceStatsKey(source), 'e|s|p|q')
})

test('new observation decays old accumulator and cancellation is score-neutral', () => {
  let stats = emptySourceStats()
  stats = { ...stats, attempts: 100, successes: 100, lastAttemptAt: 0, lastStatsAt: 1 }
  const oldScore = scoreSource(stats, 1)
  const failed = recordSourceAttempt(stats, 'failure', 1 + 12 * 60 * 60 * 1000)
  assert.ok(failed.successes < 50, `expected decay, got ${failed.successes}`)
  const beforeCancel = scoreSource(failed, 1 + 12 * 60 * 60 * 1000)
  const afterCancel = scoreSource(recordSourceAttempt(failed, 'canceled', 1 + 12 * 60 * 60 * 1000), 1 + 12 * 60 * 60 * 1000)
  assert.equal(afterCancel, beforeCancel)
  assert.ok(oldScore > 0)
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
