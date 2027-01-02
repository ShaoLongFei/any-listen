import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SharedDownloadCache } from '../proxyServer/cache.ts'
import { proxyServerState } from '../proxyServer/state.ts'
import { recoveredHigherTrackWinner, recoveredWinner, winnerCacheKey, writeWinnerToCache } from './winnerCache.ts'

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

test('same-track quality deduplication: reuses existing higher quality, never caches lower over higher, and replaces older lower when higher finishes', async (t) => {
  await fixture(t)
  // 1. Store 128k first, then flac for the same trackKey -> 128k gets evicted automatically
  const low = await writeWinnerToCache('https://cdn.test/low', new Response(wav).body, {
    contentId: 'dedup1', trackKey: 'kg:dedup1', source: 'kg', quality: '128k', ext: 'wav',
  })
  await low.completed
  assert.equal(proxyServerState.sharedCache.entries.size, 1)

  const high = await writeWinnerToCache('https://cdn.test/high', new Response(wav).body, {
    contentId: 'dedup1', trackKey: 'kg:dedup1', source: 'kg', quality: 'flac', ext: 'wav',
  })
  await high.completed
  assert.equal(proxyServerState.sharedCache.entries.size, 1)
  const remaining = [...proxyServerState.sharedCache.entries.values()][0]
  assert.equal(remaining.meta?.quality, 'flac')

  // 2. Looking up a lower requested quality reuses the existing flac file
  const reused = recoveredHigherTrackWinner('kg:dedup1', '128k')
  assert.ok(reused)
  assert.equal(reused.quality, 'flac')
  assert.equal(reused.url, high.url)

  // 3. Attempting to write a 320k stream while flac is already cached returns the flac copy and writes nothing new
  const blockedLow = await writeWinnerToCache('https://cdn.test/mid', new Response(wav).body, {
    contentId: 'dedup1', trackKey: 'kg:dedup1', source: 'kg', quality: '320k', ext: 'wav',
  })
  assert.equal(blockedLow.url, high.url)
  assert.equal(blockedLow.quality, 'flac')
  assert.equal(proxyServerState.sharedCache.entries.size, 1)
})

test('recoveredWinner and recoveredHigherTrackWinner reject stale cached clips shorter than minBytes', async (t) => {
  await fixture(t)
  const smallClip = await writeWinnerToCache('https://cdn.test/clip.m4a', new Response(wav).body, {
    requestKey: 'reqshort1234', contentId: 'clip1', trackKey: 'mg:clip1', source: 'mg', quality: '128k', ext: 'm4a',
  })
  await smallClip.completed
  assert.equal(proxyServerState.sharedCache.entries.size, 1)

  // Stale 19-byte entry must be ignored when minBytes is 500_000 (simulating 496KB clip vs 1.9MB floor)
  assert.equal(recoveredWinner('reqshort1234', 500_000), undefined)
  assert.equal(recoveredHigherTrackWinner('mg:clip1', '64k', 500_000), undefined)
})

test('writeWinnerToCache rejects tail-moov M4A trial clip post-download and removes temp file', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'winner-m4a-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  proxyServerState.sharedCache = new SharedDownloadCache({ dir, quotaBytes: 10 * 1024 * 1024 })
  proxyServerState.proxyBaseUrl = 'http://proxy.test'

  const box = (type, payload) => {
    const header = Buffer.alloc(8)
    header.writeUInt32BE(8 + payload.length, 0)
    if (typeof type === 'string') header.write(type, 4, 'latin1')
    else type.copy(header, 4)
    return Buffer.concat([header, payload])
  }
  const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42isom', 'latin1'))
  const mvhdPayload = Buffer.alloc(100)
  mvhdPayload.writeUInt32BE(44100, 12)
  mvhdPayload.writeUInt32BE(Math.round(41.5 * 44100), 16)
  const moov = box('moov', box('mvhd', mvhdPayload))
  const mdat = box('mdat', Buffer.alloc(64 * 1024, 0xaa))
  const tailM4a = Buffer.concat([ftyp, mdat, moov])

  const res = await writeWinnerToCache('https://cdn.test/trial.m4a', new Response(tailM4a).body, {
    requestKey: 'reqm4a123456',
    contentId: 'trial1',
    trackKey: 'mg:trial1',
    source: 'mg',
    quality: '128k',
    ext: 'm4a',
    name: 'The Way I Still Love You',
    expectedSeconds: 228,
  })
  await assert.rejects(res.completed, /trial|short|duration/i)
  assert.equal(proxyServerState.sharedCache.entries.size, 0)
})

test('writeWinnerToCache forwards contentLength to beginWriter so partial entry exposes known size', async (t) => {
  await fixture(t)
  let releaseTail
  const tailGate = new Promise((resolve) => { releaseTail = resolve })
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(wav.subarray(0, 12))
      await tailGate
      controller.enqueue(wav.subarray(12))
      controller.close()
    },
  })
  const res = await writeWinnerToCache('https://cdn.test/known.wav', stream, {
    contentId: 'known-size',
    source: 'x',
    quality: '128k',
    ext: 'wav',
    contentLength: wav.byteLength,
  })
  const entry = [...proxyServerState.sharedCache.entries.values()][0]
  assert.equal(entry.status, 'partial')
  assert.equal(entry.size, wav.byteLength)
  releaseTail()
  await res.completed
  assert.equal(entry.status, 'complete')
  assert.equal(entry.bytesWritten, wav.byteLength)
})

test('writeWinnerToCache with refresh=true bypasses recoveredHigherTrackWinner and replaces corrupted deterministic cache entry', async (t) => {
  await fixture(t)
  const corrupt = new TextEncoder().encode('RIFFxxxxWAVEcorrupt')
  const fresh = new TextEncoder().encode('RIFFxxxxWAVEfresh!!')

  // Store a corrupted flac copy and a same-quality entry
  const initial = await writeWinnerToCache('https://cdn.test/song.wav?sig=1', new Response(corrupt).body, {
    requestKey: 'reqrefresh01',
    contentId: 'song-ref',
    trackKey: 'tx:song-ref',
    source: 'tx',
    quality: 'flac',
    ext: 'wav',
  })
  await initial.completed

  // Pin an active reader on the corrupted entry to simulate a still-closing <audio> socket
  const oldKey = [...proxyServerState.sharedCache.entries.keys()][0]
  const pinnedStream = await proxyServerState.sharedCache.read(oldKey)
  assert.ok(pinnedStream)

  // Refresh with a lower quality (320k) must NOT return the corrupted flac copy, and must replace it with fresh bytes
  const refreshedLower = await writeWinnerToCache('https://cdn.test/song.wav?sig=2', new Response(fresh).body, {
    requestKey: 'reqrefresh01',
    contentId: 'song-ref',
    trackKey: 'tx:song-ref',
    source: 'tx',
    quality: '320k',
    ext: 'wav',
    refresh: true,
  })
  await refreshedLower.completed
  assert.equal(refreshedLower.quality, '320k')
  assert.equal(proxyServerState.sharedCache.entries.size, 1)

  const newEntry = [...proxyServerState.sharedCache.entries.values()][0]
  assert.equal(await fs.readFile(newEntry.filePath, 'utf8'), 'RIFFxxxxWAVEfresh!!')

  // Refreshing the exact same deterministic key must also overwrite with new bytes
  const fresh2 = new TextEncoder().encode('RIFFxxxxWAVEfresh02')
  const refreshedSame = await writeWinnerToCache('https://cdn.test/song.wav?sig=3', new Response(fresh2).body, {
    requestKey: 'reqrefresh01',
    contentId: 'song-ref',
    trackKey: 'tx:song-ref',
    source: 'tx',
    quality: '320k',
    ext: 'wav',
    refresh: true,
  })
  await refreshedSame.completed
  const replacedEntry = [...proxyServerState.sharedCache.entries.values()][0]
  assert.equal(await fs.readFile(replacedEntry.filePath, 'utf8'), 'RIFFxxxxWAVEfresh02')

  pinnedStream.destroy()
})
