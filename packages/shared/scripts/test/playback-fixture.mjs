import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'

// Two adjacent seconds of an original continuous waveform, not third-party recordings.
export function makeWav(part) {
  const rate = 48000
  const wav = Buffer.alloc(44 + rate * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(rate * 2, 40)
  for (let i = 0; i < rate; i++)
    wav.writeInt16LE(Math.round(4096 * Math.cos((2 * Math.PI * 440.0625 * (part * rate + i)) / rate)), 44 + 2 * i)
  return wav
}

// Cache is deliberately fixture-only. no-store prevents the browser cache masking a miss.
export async function serveFixture() {
  const cache = new Map()
  let upstreamReads = 0
  const html = await readFile(new URL('./playback-fixture.html', import.meta.url))
  const server = createServer(async (req, res) => {
    const path = req.url
    res.setHeader('Cache-Control', 'no-store')
    if (['/playback-pcm.mjs', '/playback-worklet.js'].includes(path)) {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(await readFile(new URL('.' + path, import.meta.url)))
    }
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(html)
    }
    if (path === '/stats') return res.end(JSON.stringify({ upstreamReads }))
    if (!['/a.wav', '/b-cold.wav', '/b-warm.wav'].includes(path)) {
      res.writeHead(404)
      return res.end()
    }
    if (!cache.has(path)) {
      upstreamReads++
      cache.set(
        path,
        delay(180).then(() => makeWav(path === '/a.wav' ? 0 : 1))
      )
    }
    const data = await cache.get(path)
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': data.length })
    res.end(data)
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  return { server, url: `http://127.0.0.1:${server.address().port}` }
}
