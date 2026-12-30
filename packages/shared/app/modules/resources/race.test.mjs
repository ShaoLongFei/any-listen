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
test('minExpectedAudioBytes enforces proportional platform-aware floors and skips short or unknown durations', () => {
  assert.equal(parseIntervalSeconds('03:45'), 225)
  // Default / wy floor: 6500 B/s (~52 kbps) — no 256 KiB cap, safely below 64 kbps podcasts
  assert.equal(minExpectedAudioBytes('03:48'), 228 * 6500)
  assert.equal(minExpectedAudioBytes('03:48', { platform: 'wy' }), 228 * 6500)
  assert.equal(minExpectedAudioBytes('01:01', { platform: 'wy' }), 61 * 6500)
  // Migu (mg): 8500 B/s (~68 kbps) — rejects 41.5s 496KB preview while allowing 96k AAC live cuts
  assert.equal(minExpectedAudioBytes('03:48', { platform: 'mg' }), 228 * 8500)
  // Kugou / Kuwo (kg / kw): 9500 B/s (~76 kbps)
  assert.equal(minExpectedAudioBytes('03:48', { platform: 'kg' }), 228 * 9500)
  assert.equal(minExpectedAudioBytes('03:48', { platform: 'kw' }), 228 * 9500)
  // QQ Music (tx): 10000 B/s (~80 kbps) — rejects 60s (938KB) and 120s (1.88MB) previews
  assert.equal(minExpectedAudioBytes('03:48', { platform: 'tx' }), 228 * 10000)
  assert.equal(minExpectedAudioBytes('00:30'), 0)
  assert.equal(minExpectedAudioBytes(undefined), 0)
})
test('raceMusicUrls rejects a fast 60s 320k/FLAC VIP preview during prefix probe so full-length candidate wins', async () => {
  // Build a valid 60s FLAC header (60s vs expected 228s = 26%) and a valid 228s FLAC header
  const makeFlac = (sec) => {
    const sampleRate = 44100
    const totalSamples = BigInt(sampleRate * sec)
    const buf = new Uint8Array(42)
    buf.set(bytes.encode('fLaC'), 0)
    buf[4] = 0x80
    buf[7] = 34
    buf[18] = (sampleRate >> 12) & 0xff
    buf[19] = (sampleRate >> 4) & 0xff
    buf[20] = ((sampleRate & 0x0f) << 4) | 2
    buf[21] = (15 << 4) | Number((totalSamples >> 32n) & 0x0fn)
    new DataView(buf.buffer).setUint32(22, Number(totalSamples & 0xffffffffn), false)
    return buf
  }
  const makeBinSource = (id, buf, delayMs = 0) => ({
    id,
    delayMs,
    run: async () => ({ url: id }),
    openCandidate: async () => new ReadableStream({
      start(c) { c.enqueue(buf); c.close() },
    }),
  })
  const previewCandidate = makeBinSource('vip-preview', makeFlac(60))
  const fullCandidate = makeBinSource('full-track', makeFlac(228), 10)
  const winner = await raceMusicUrls([previewCandidate, fullCandidate], {
    expectedSeconds: 228,
    trackName: 'The Way I Still Love You',
    platform: 'tx',
    prepare: async (result, stream) => { await stream.cancel(); return result },
  })
  assert.equal(winner.url, 'full-track')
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

test('raceMusicUrls forwards uncompressed upstream contentLength to prepare metadata', async (t) => {
  const wavBytes = new Uint8Array(64)
  wavBytes.set(bytes.encode('RIFF'), 0)
  wavBytes.set(bytes.encode('WAVE'), 8)
  const origFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = origFetch })
  globalThis.fetch = async (url) => {
    const isGzip = String(url).includes('gzip')
    return new Response(wavBytes, {
      status: 200,
      headers: {
        'content-type': 'audio/wav',
        'content-length': String(wavBytes.byteLength),
        ...(isGzip ? { 'content-encoding': 'gzip' } : { 'accept-ranges': 'bytes' }),
      },
    })
  }
  let capturedMeta
  await raceMusicUrls([{ id: 'plain', run: async () => ({ url: 'https://cdn.test/song.wav' }) }], {
    prepare: async (result, stream, meta) => {
      capturedMeta = meta
      await stream.cancel()
      return result
    },
  })
  assert.equal(capturedMeta.contentLength, wavBytes.byteLength)
  assert.equal(capturedMeta.acceptRanges, 'bytes')

  let gzipMeta
  await raceMusicUrls([{ id: 'gzipped', run: async () => ({ url: 'https://cdn.test/gzip.wav' }) }], {
    prepare: async (result, stream, meta) => {
      gzipMeta = meta
      await stream.cancel()
      return result
    },
  })
  assert.equal(gzipMeta.contentLength, undefined)
})

test('raceMusicUrls probes tail-moov M4A in parallel via Range: rejects trial clip early and forwards tailRange for valid track', async (t) => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')

  const box = (type, payload) => {
    const header = Buffer.alloc(8)
    header.writeUInt32BE(8 + payload.length, 0)
    header.write(type, 4, 'latin1')
    return Buffer.concat([header, payload])
  }
  const makeTailM4a = (sec) => {
    const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42isom', 'latin1'))
    const mdat = box('mdat', Buffer.alloc(128 * 1024, 0x55))
    const mvhd = Buffer.alloc(100)
    mvhd.writeUInt32BE(44100, 12)
    mvhd.writeUInt32BE(Math.round(sec * 44100), 16)
    const moov = box('moov', box('mvhd', mvhd))
    return Buffer.concat([ftyp, mdat, moov])
  }

  const trialBuf = makeTailM4a(41.5)
  const fullBuf = makeTailM4a(228)
  const rangeRequests = []

  const server = createServer((req, res) => {
    const buf = req.url === '/trial.m4a' ? trialBuf : fullBuf
    const range = req.headers.range
    if (range) {
      rangeRequests.push({ url: req.url, range })
      const m = /^bytes=(\d+)-(\d*)$/.exec(range)
      const start = Number(m[1])
      const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1
      const slice = buf.subarray(start, end + 1)
      res.writeHead(206, {
        'content-type': 'audio/mp4',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${end}/${buf.length}`,
        'content-length': String(slice.length),
      })
      res.end(slice)
      return
    }
    res.writeHead(200, {
      'content-type': 'audio/mp4',
      'accept-ranges': 'bytes',
      'content-length': String(buf.length),
    })
    res.end(buf)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise((r) => server.close(r)) })
  const origin = `http://127.0.0.1:${server.address().port}`

  let capturedMeta
  const winner = await raceMusicUrls(
    [
      { id: 'trial', run: async () => ({ url: `${origin}/trial.m4a` }) },
      { id: 'full', delayMs: 20, run: async () => ({ url: `${origin}/full.m4a` }) },
    ],
    {
      expectedSeconds: 228,
      trackName: 'Full Song',
      platform: 'mg',
      prepare: async (result, stream, meta) => {
        capturedMeta = meta
        const chunks = []
        const reader = stream.getReader()
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          chunks.push(Buffer.from(value))
        }
        assert.deepEqual(Buffer.concat(chunks), fullBuf, 'winner head stream must stay intact from byte 0')
        return result
      },
    }
  )

  assert.equal(winner.url, `${origin}/full.m4a`, 'trial tail-moov M4A must be rejected early via parallel Range probe')
  assert.ok(rangeRequests.some((r) => r.url === '/trial.m4a'), 'must send Range request to inspect trial tail moov')
  assert.ok(rangeRequests.some((r) => r.url === '/full.m4a'), 'must send parallel Range request for full tail moov')
  assert.ok(capturedMeta.tailRange, 'winner metadata must include attached tailRange')
  const tailData = await capturedMeta.tailRange.promise
  assert.ok(tailData && tailData.byteLength > 0)
})
