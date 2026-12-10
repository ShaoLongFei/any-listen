import assert from 'node:assert/strict'
import test from 'node:test'
import { SourceDiagnostics, createTraceId } from './sourceDiagnostics.ts'

test('diagnostics redact hosts and expose source/cache ratios', () => {
  const d = new SourceDiagnostics(10)
  const traceId = createTraceId()
  d.record({ traceId, at: 1, stage: 'request', sourceId: 'a', host: 'https://user:secret@192.168.1.2:8080/path' })
  d.record({ traceId, at: 2, stage: 'winner', sourceId: 'a', host: 'https://192.168.1.2/x', ok: true })
  d.record({ traceId, at: 3, stage: 'loser', sourceId: 'b', host: 'api.example.com/x' })
  d.record({ traceId, at: 4, stage: 'cache', cache: 'hit', ok: true })
  d.record({ traceId, at: 5, stage: 'cache', cache: 'miss', ok: false })
  d.record({ traceId, at: 6, stage: 'first-byte', durationMs: 100 })
  d.record({ traceId, at: 7, stage: 'first-byte', durationMs: 300 })
  const s = d.snapshot()
  assert.equal(s.sourceWinners.a, 1)
  assert.equal(s.cache.hits, 1)
  assert.equal(s.cache.misses, 1)
  assert.equal(s.cache.requests, 2)
  assert.equal(s.firstByte.p50Ms, 300)
  assert.equal(s.firstByte.p95Ms, 300)
  assert.ok(!JSON.stringify(s).includes('secret'))
  assert.ok(!JSON.stringify(s).includes('192.168.1.2'))
  assert.equal(s.sourceAttempts.a, 1)
  d.record({ traceId, at: 8, stage: 'error', host: 'http://[::1]/private', details: { url: 'https://host/token', message: 'raw exception', retries: 1 } })
  const safe = JSON.stringify(d.snapshot())
  assert.ok(!safe.includes('::1') && !safe.includes('raw exception') && !safe.includes('/token'))
})

test('diagnostics are bounded and resettable', () => {
  const d = new SourceDiagnostics(2)
  d.record({ traceId: '1', at: 1, stage: 'request' })
  d.record({ traceId: '1', at: 2, stage: 'request' })
  d.record({ traceId: '1', at: 3, stage: 'request' })
  assert.equal(d.snapshot().events.length, 2)
  d.reset()
  assert.equal(d.snapshot().events.length, 0)
})

test('management summary exports only numbered sources and aggregate observations', () => {
  const d = new SourceDiagnostics()
  const record = (sourceId: string, stage: 'winner' | 'request') => d.record({ traceId: 'private-trace', at: 1, stage, sourceId })
  for (const id of ['secret-A', 'secret-B', 'secret-B']) { record(id, 'request'); record(id, 'winner') }
  const summary = d.summary()
  assert.deepEqual(summary.sources.map(s => s.winners), [1, 2])
  assert.deepEqual(summary.sources.map(s => s.attempts), [1, 2])
  assert.ok(!JSON.stringify(summary).includes('secret') && !JSON.stringify(summary).includes('private'))
  assert.deepEqual(Object.keys(summary).sort(), ['cache', 'firstByte', 'interruptions', 'sources'])
})
