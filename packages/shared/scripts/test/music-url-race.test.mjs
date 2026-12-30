import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const require = createRequire(import.meta.url)

const { outputFiles: [bundle] } = await build({
  stdin: {
    resolveDir: root,
    contents: `
      export { initCommon } from './packages/shared/app/common/index.ts'
      export { initService } from './packages/shared/app/modules/resources/shared.ts'
      export { prepareMusicUrl } from './packages/shared/app/modules/resources/musicUrl.ts'
      export { initProxyServer, proxyServerState } from './packages/shared/app/modules/proxyServer/index.ts'
    `,
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  define: { 'import.meta.env': '{}' },
})

const wavPayload = (() => {
  const buf = Buffer.alloc(64)
  buf.write('RIFF', 0, 'latin1')
  buf.writeUInt32LE(56, 4)
  buf.write('WAVE', 8, 'latin1')
  return buf
})()

const makeTrack = (source, id, name = 'Test Song') => ({
  id: `${source}_${id}`,
  name,
  singer: 'Artist',
  interval: '00:30',
  meta: {
    source,
    musicId: id,
    albumName: 'Album',
    qualitys: { '128k': {} },
  },
})

async function setupEnv(t, handlers) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'music-url-race-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const server = createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const waitMs = Number(u.searchParams.get('delay') ?? 0)
    const status = Number(u.searchParams.get('status') ?? 200)
    const send = () => {
      if (res.destroyed) return
      if (status !== 200) {
        res.writeHead(status).end()
        return
      }
      res.writeHead(200, {
        'content-type': 'audio/wav',
        'content-length': String(wavPayload.byteLength),
        'accept-ranges': 'bytes',
      })
      res.end(wavPayload)
    }
    if (waitMs > 0) {
      const timer = setTimeout(send, waitMs)
      res.on('close', () => clearTimeout(timer))
    } else {
      send()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  })
  const origin = `http://127.0.0.1:${server.address().port}`

  const mod = { exports: {} }
  new Function('module', 'exports', 'require', bundle.text)(mod, mod.exports, require)
  const h = mod.exports

  h.initCommon({
    getSettings: () => ({ 'player.sourceRacing': true, 'player.audioPrefetch': true, 'player.playQuality': '128k' }),
    logger: console,
  })
  await h.initProxyServer(origin, '/proxy', dir)

  const platforms = handlers.platforms ?? ['tx', 'wy', 'kw']
  const candidates = handlers.candidates ?? platforms.map((p) => ({
    extensionId: `ext-${p}`,
    sourceId: p,
    scriptId: `script-${p}`,
    qualities: ['128k'],
  }))

  await h.initService({
    getResourceList: async () => ({
      resources: {
        musicUrl: platforms.map((p) => ({ extensionId: `ext-${p}`, id: p })),
        musicSearch: platforms.map((p) => ({ extensionId: `ext-${p}`, id: p })),
      },
    }),
    getEnabledMusicUrlCandidates: async () => candidates,
    resolveMusicUrlByScriptId: async (req) => handlers.resolveUrl(req),
    resourceAction: async (action, payload) => {
      if (action === 'musicSearch') return handlers.search(payload)
      throw new Error(`unexpected action ${action}`)
    },
  })

  return { origin, h }
}

test('after alternativeDelayMs, cross-platform search starts in parallel without cancelling primary; primary can still win', async (t) => {
  const stages = []
  let altSearchCount = 0
  let envOrigin = ''
  const { origin, h } = await setupEnv(t, {
    resolveUrl: async ({ scriptId }) => {
      if (scriptId === 'script-tx') {
        await delay(140)
        return { url: `${envOrigin}/primary.wav`, quality: '128k' }
      }
      await delay(500)
      return { url: `${envOrigin}/alt.wav`, quality: '128k' }
    },
    search: async ({ source }) => {
      altSearchCount++
      return { list: [makeTrack(source, `alt-${source}`)], total: 1 }
    },
  })
  envOrigin = origin

  const media = await h.prepareMusicUrl({
    musicInfo: makeTrack('tx', 'slow-primary'),
    quality: '128k',
    urgent: true,
    alternativeDelayMs: 60,
    totalTimeoutMs: 600,
    onStage: (stage) => stages.push(stage),
  })
  await media.completed
  assert.ok(altSearchCount >= 1, 'alternative search must have started after alternativeDelayMs')
  assert.deepEqual(stages, ['primary', 'alternatives'])
  assert.match(media.url, /\.wav$/)
  const entry = [...h.proxyServerState.sharedCache.entries.values()][0]
  assert.equal(entry.meta?.source, 'tx', 'primary should still be allowed to win after alternatives start')
})

test('when primary fails early, cross-platform alternatives launch immediately in parallel and fastest wins', async (t) => {
  const stages = []
  let envOrigin = ''
  const { origin, h } = await setupEnv(t, {
    resolveUrl: async ({ scriptId }) => {
      if (scriptId === 'script-tx') throw new Error('vip trial rejected')
      return { url: `${envOrigin}/${scriptId}.wav`, quality: '128k' }
    },
    search: async ({ source }) => {
      if (source === 'wy') {
        await delay(2000)
        return { list: [makeTrack('wy', 'slow')], total: 1 }
      }
      await delay(20)
      return { list: [makeTrack('kw', 'fast')], total: 1 }
    },
  })
  envOrigin = origin

  const started = Date.now()
  const media = await h.prepareMusicUrl({
    musicInfo: makeTrack('tx', 'early-fail'),
    quality: '128k',
    urgent: true,
    alternativeDelayMs: 5_000,
    totalTimeoutMs: 1_000,
    onStage: (stage) => stages.push(stage),
  })
  await media.completed
  assert.ok(Date.now() - started < 400, 'fast parallel alternative must win without waiting for 5s trigger or slow wy search')
  assert.deepEqual(stages, ['primary', 'alternatives'])
  const entry = [...h.proxyServerState.sharedCache.entries.values()][0]
  assert.equal(entry.meta?.source, 'kw')
})

test('totalTimeoutMs caps overall primary + alternative resolution time', async (t) => {
  const stages = []
  let envOrigin = ''
  const { origin, h } = await setupEnv(t, {
    resolveUrl: async () => {
      await delay(2000)
      return { url: `${envOrigin}/never.wav`, quality: '128k' }
    },
    search: async ({ source }) => {
      await delay(2000)
      return { list: [makeTrack(source, 'never')], total: 1 }
    },
  })
  envOrigin = origin

  const started = Date.now()
  await assert.rejects(
    h.prepareMusicUrl({
      musicInfo: makeTrack('tx', 'timeout-song'),
      quality: '128k',
      urgent: true,
      alternativeDelayMs: 50,
      totalTimeoutMs: 180,
      onStage: (stage) => stages.push(stage),
    }),
    /timeout|deadline/i
  )
  const elapsed = Date.now() - started
  assert.ok(elapsed >= 150 && elapsed < 600, `expected ~180ms timeout, got ${elapsed}ms`)
  assert.deepEqual(stages, ['primary', 'alternatives'])
})
