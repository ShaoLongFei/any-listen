import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { createGuestHandler } from './handler.mjs'
import { createGuestRuntime } from './provider.mjs'

test(
  'isolated release: search → same-origin audio handle → Chrome PCM decode',
  { skip: process.env.GUEST_LIVE !== '1', timeout: 120000 },
  async (t) => {
    const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
    const runtime = await createGuestRuntime(path.resolve('build/server'))
    t.after(() => runtime.close())
    const handle = createGuestHandler({ enabled: true, providers: runtime.providers })
    const server = createServer(async (req, res) => {
      if (req.url === '/')
        return res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Guest audio verification</title>')
      const response = await handle(req.method, req.url)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    const browser = await chromium.launch({ channel: 'chrome' })
    t.after(() => browser.close())
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    const result = await page.evaluate(async () => {
      const list = await (await fetch(`/guest/search?source=kw&q=${encodeURIComponent('晴天')}`)).json()
      if (!/^\/guest\/audio\/[a-f0-9]{32}$/.test(list[0]?.play)) throw Error('Missing issued track')
      const media = await fetch(list[0].play)
      if (!media.ok) throw Error('No live audio')
      const bytes = await media.arrayBuffer(),
        size = bytes.byteLength,
        ctx = new OfflineAudioContext(2, 1, 44100),
        pcm = await ctx.decodeAudioData(bytes)
      return {
        tracks: list.length,
        title: list[0].name,
        bytes: size,
        type: media.headers.get('content-type'),
        seconds: pcm.duration,
        channels: pcm.numberOfChannels,
        frames: pcm.length,
        nonSilent: pcm.getChannelData(0).some((n) => Math.abs(n) > 0.001),
      }
    })
    assert.ok(result.nonSilent && result.seconds > 1 && result.tracks > 0)
    t.diagnostic(JSON.stringify(result))
  }
)
