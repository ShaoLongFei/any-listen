import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SharedDownloadCache } from '../proxyServer/cache.ts'
import { proxyServerState } from '../proxyServer/state.ts'
import { winnerCacheKey, writeWinnerToCache } from './winnerCache.ts'

const wav = new TextEncoder().encode('RIFFxxxxWAVEpayload')

async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'winner-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  proxyServerState.sharedCache = new SharedDownloadCache({ dir, quotaBytes: 1024 })
  proxyServerState.proxyBaseUrl = 'http://proxy.test'
}

test('cache identity uses content/version/quality/source, not signed URL or mp3 suffix', async () => {
  const a = winnerCacheKey('https://cdn.test/a.mp3?sig=one', { contentId: 'song', version: 'v1', quality: '320k', source: 'netease' })
  const b = winnerCacheKey('https://cdn.test/a.mp3?sig=two', { contentId: 'song', version: 'v1', quality: '320k', source: 'netease' })
  const c = winnerCacheKey('https://cdn.test/a.mp3?sig=two', { contentId: 'song', version: 'v2', quality: '320k', source: 'netease' })
  assert.equal(a, b); assert.notEqual(a, c); assert.match(a, /\.[a-z0-9]+$/)
})

test('reuses completed item and releases joiner reference', async (t) => {
  await fixture(t)
  const first = await writeWinnerToCache('https://cdn.test/a', new Response(wav).body, { contentId: 'song', version: '1', source: 'x', quality: '320k', ext: 'wav' })
  await first.completed
  const hit = await writeWinnerToCache('https://cdn.test/other?sig=x', new Response(wav).body, { contentId: 'song', version: '1', source: 'x', quality: '320k', ext: 'wav' })
  assert.equal(hit.url, first.url); await hit.completed
  const key = [...proxyServerState.sharedCache.entries.keys()][0]
  assert.equal(proxyServerState.sharedCache.get(key).refs, 0)
})

test('throttle, buffering and cancellation prevent publishing short data', async (t) => {
  await fixture(t)
  const controller = new AbortController(); let buffered = 0; let throttled = 0
  const stream = new ReadableStream({
    start(c) { c.enqueue(wav.subarray(0, 8)) },
  })
  let announce
  const started = new Promise(resolve => { announce = resolve })
  const result = await writeWinnerToCache('https://cdn.test/a', stream, { contentId: 'cancel', source: 'x', signal: controller.signal, onBuffering: n => { buffered += n; announce() }, throttle: async n => { throttled += n } })
  await started
  controller.abort()
  await assert.rejects(result.completed)
  assert.equal(buffered, 8); assert.equal(throttled, 8)
  assert.equal(proxyServerState.sharedCache.entries.size, 0)
})
