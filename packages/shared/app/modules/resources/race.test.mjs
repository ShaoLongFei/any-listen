import assert from 'node:assert/strict'
import test from 'node:test'
import { minExpectedAudioBytes, parseIntervalSeconds, raceMusicUrls } from './race.ts'

const bytes = new TextEncoder()
const wav = ['RI', 'FF1234', 'WAVE', 'payload']
function source(id, chunks, onAbort = () => {}) {
  return {
    id,
    run: async () => ({ url: id }),
    openCandidate: async (_, signal) => {
      signal.addEventListener('abort', onAbort, { once: true })
      const parts = [...chunks]
      return new ReadableStream({ pull(c) { if (parts.length) c.enqueue(bytes.encode(parts.shift())); else c.close() } })
    },
  }
}
test('winner keeps split WAV header and body, rejects fast wrong media and aborts losers', async () => {
  let opens = 0, aborted = 0
  const good = source('good', wav)
  const open = good.openCandidate
  good.openCandidate = (...args) => { opens++; return open(...args) }
  const result = await raceMusicUrls([source('bad', ['<html>not audio</html>'], () => aborted++), good], {
    prepare: async (winner, stream) => {
      assert.equal(await new Response(stream).text(), wav.join(''))
      return winner
    },
  })
  assert.equal(result.url, 'good'); assert.equal(opens, 1); assert.equal(aborted, 1)
})
test('race reports request, first-byte, winner and loser stages', async () => {
  const stages = []
  await raceMusicUrls([source('good', wav), source('slow', wav)], {
    onAttempt: event => stages.push(event.stage),
    prepare: async result => result,
  })
  assert.ok(stages.includes('request'))
  assert.ok(stages.includes('first-byte'))
  assert.ok(stages.includes('success'))
})
test('write admission failure rejects, rather than leaving UI waiting', async () => {
  await assert.rejects(raceMusicUrls([source('good', wav)], { prepare() { throw Error('quota') } }), /quota/)
})
test('source resolution deadline also covers scripts that never settle', async () => {
  await assert.rejects(raceMusicUrls([{ id: 'slow', run: () => new Promise(() => {}) }], { timeoutMs: 10, prepare: async r => r }), /deadline/)
})
test('caller cancellation remains linked to winner while it is being consumed', async () => {
  const controller = new AbortController()
  let sourceAborted = false
  const good = source('good', wav, () => { sourceAborted = true })
  const result = await raceMusicUrls([good], { signal: controller.signal, prepare: async (winner, stream) => ({ ...winner, stream, completed: new Promise(() => {}) }) })
  controller.abort()
  assert.equal(sourceAborted, true)
  await result.stream.cancel().catch(() => {})
})
test('caller cancellation aborts all pending sources without waiting for deadline', async () => {
  const controller = new AbortController()
  let sourceSignal
  const result = raceMusicUrls([{ id: 'slow', run: signal => { sourceSignal = signal; return new Promise(() => {}) } }], {
    signal: controller.signal, timeoutMs: 500, prepare: async r => r,
  })
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(sourceSignal.aborted, true)
})
test('minExpectedAudioBytes enforces floor for normal songs and skips short or unknown durations', () => {
  assert.equal(parseIntervalSeconds('03:45'), 225)
  assert.equal(minExpectedAudioBytes('03:45'), 256 * 1024)
  assert.equal(minExpectedAudioBytes('00:50'), 200_000)
  assert.equal(minExpectedAudioBytes('00:30'), 0)
  assert.equal(minExpectedAudioBytes(undefined), 0)
})
test('hedged delayed candidate stays idle when primary wins fast, wakes on stall or early primary failure', async () => {
  let hedgeLaunched = false
  const fastPrimary = source('primary-hq', wav)
  const lazyHedge = { ...source('hedge-lq', wav), delayMs: 200, run: async () => { hedgeLaunched = true; return { url: 'hedge-lq' } } }
  const fastRes = await raceMusicUrls([fastPrimary, lazyHedge], { prepare: async (r, s) => { await s.cancel(); return r } })
  assert.equal(fastRes.url, 'primary-hq')
  assert.equal(hedgeLaunched, false, 'fast primary must not trigger delayed hedge')

  // Primary fails immediately -> hedge wakes up immediately without waiting 2000ms
  const started = Date.now()
  let earlyHedgeLaunched = false
  const failPrimary = { id: 'fail-hq', run: async () => { throw new Error('vip only') } }
  const earlyHedge = { ...source('hedge-early', wav), delayMs: 2000, run: async () => { earlyHedgeLaunched = true; return { url: 'hedge-early' } } }
  const earlyRes = await raceMusicUrls([failPrimary, earlyHedge], { prepare: async (r, s) => { await s.cancel(); return r } })
  assert.equal(earlyHedgeLaunched, true)
  assert.equal(earlyRes.url, 'hedge-early')
  assert.ok(Date.now() - started < 500, 'hedge should wake immediately when all primaries fail')

  // Primary stalls -> hedge launches after delayMs and wins
  const stallPrimary = { id: 'stall-hq', run: () => new Promise(() => {}) }
  const stallHedge = { ...source('hedge-stall', wav), delayMs: 25 }
  const stallRes = await raceMusicUrls([stallPrimary, stallHedge], { timeoutMs: 500, prepare: async (r, s) => { await s.cancel(); return r } })
  assert.equal(stallRes.url, 'hedge-stall')
})
