// Run from repo root: node --test packages/shared/scripts/test/prefetch-integration.test.mjs
// This bundles the shared production host path (same as Web IPC), not the Web UI/IPC transport.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { build } from 'esbuild'

import { makeWav } from './playback-fixture.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const source = 'prefetch-fixture'
const names = ['a', 'b', 'c']
const track = (id) => ({ id, name: id, singer: 'Fixture', isLocal: false, meta: { source, musicId: id } })
const firstBytes = 16 * 1024
const fixtureAudio = makeWav(0)
const timeout = () => AbortSignal.timeout(4000)

async function until(f, description) {
  const end = Date.now() + 4000
  while (Date.now() < end) {
    if (await f()) return
    await delay(10)
  }
  assert.fail(description)
}

function gate() {
  let open
  const wait = new Promise((resolve) => { open = resolve })
  return { open, wait }
}

async function fixture(t) {
  const tmp = await realpath(tmpdir())
  const dir = await mkdtemp(join(tmp, 'prefetch-integration-'))
  t.after(async () => {
    const resolved = await realpath(dir)
    assert.equal(dirname(resolved), tmp)
    assert.ok(basename(resolved).startsWith('prefetch-integration-'))
    await rm(resolved, { recursive: true })
  })
  const bundle = join(dir, 'host.cjs')
  await build({
    absWorkingDir: root,
    stdin: { resolveDir: root, contents: `
      export { initCommon } from './packages/shared/app/common/index.ts'
      export { initService } from './packages/shared/app/modules/resources/shared.ts'
      export * from './packages/shared/app/modules/resources/prepareHost.ts'
      export { getMusicUrl, prepareMusicUrl } from './packages/shared/app/modules/resources/musicUrl.ts'
      export * from './packages/shared/app/modules/resources/sourceScoreStore.ts'
      export * from './packages/shared/app/modules/resources/sourceDiagnostics.ts'
      export { initProxyServer, proxyRequest } from './packages/shared/app/modules/proxyServer/index.ts'
    ` },
    define: { 'import.meta.env.VITE_IS_DESKTOP': 'false' },
    bundle: true, platform: 'node', outfile: bundle, logLevel: 'silent',
  })
  const { default: host } = await import(pathToFileURL(bundle))
  const settings = { 'player.playQuality': '128k', 'player.sourceRacing': true, 'player.audioPrefetch': true }
  host.initCommon({ getSettings: () => settings, logger: console })
  const gets = []
  const scripts = []
  const stages = new Map()
  const stageFor = (id) => {
    if (!stages.has(id)) stages.set(id, { first: gate(), tail: gate() })
    return stages.get(id)
  }
  const server = createServer(async (req, res) => {
    const [route, id, candidate] = String(req.url).slice(1).split('/')
    if (route === 'proxy') {
      try {
        const result = await host.proxyRequest(id, req.headers)
        if (!result) return res.writeHead(404).end()
        res.writeHead(result.statusCode, result.headers)
        if (result.body) await pipeline(result.body, res)
        else res.end()
      } catch { res.destroy() }
      return
    }
    if (route !== 'fixture' || req.method !== 'GET' || !names.includes(candidate)) return res.writeHead(404).end()
    const record = { id, candidate, closed: false, complete: false }
    gets.push(record)
    res.on('close', () => { record.closed = true })
    if (id === 'scoring' && candidate === 'c') return res.writeHead(403, { 'Content-Type': 'audio/wav' }).end(fixtureAudio)
    if (candidate !== 'a') return // Their valid media would arrive after the winner; keep pending to observe cancellation.
    const stage = stageFor(id)
    await stage.first.wait
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': fixtureAudio.length, 'Cache-Control': 'no-store' })
    res.write(fixtureAudio.subarray(0, firstBytes))
    await stage.tail.wait
    if (res.destroyed) return
    record.complete = true
    res.end(fixtureAudio.subarray(firstBytes))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const { first, tail } of stages.values()) { first.open(); tail.open() }
    const closed = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    return closed
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  await host.initProxyServer(origin, `${origin}/proxy`, dir)
  const candidates = names.map((extensionId) => ({ extensionId, id: source, name: `Authorized fixture ${extensionId}` }))
  // Replace only the worker boundary. Real host registry, racing, cache and proxy remain in use.
  await host.initService({
    getResourceList: async () => ({ resources: { musicUrl: candidates } }),
    getEnabledMusicUrlCandidates: async () => candidates.map(c => ({ extensionId: c.extensionId, sourceId: c.id, scriptId: `script-${c.extensionId}` })),
    async resolveMusicUrlByScriptId({ musicInfo, scriptId, quality }) {
      const extensionId = scriptId.replace(/^script-/, '')
      assert.ok(names.includes(extensionId))
      scripts.push({ id: musicInfo.id, extensionId, scriptId })
      return { url: `${origin}/fixture/${encodeURIComponent(musicInfo.id)}/${extensionId}`, quality }
    },
    async resourceAction(action, { musicInfo, extensionId, source: requestedSource, quality }) {
      assert.equal(action, 'musicUrl')
      assert.equal(requestedSource, source)
      assert.ok(names.includes(extensionId))
      scripts.push({ id: musicInfo.id, extensionId })
      return { url: `${origin}/fixture/${encodeURIComponent(musicInfo.id)}/${extensionId}`, quality }
    },
  })
  const client = () => {
    let close
    const scope = host.preparationSession({}, (release) => { close = release })
    return {
      close,
      set: (tracks) => host.setSessionPrefetch(scope, 'queue', tracks),
      status: (track) => host.sessionPreparation(scope, track),
      play: (musicInfo, traceId) => host.sessionMusicUrl(scope, { musicInfo, traceId }, host.getMusicUrl),
    }
  }
  const read = async (url, headers) => {
    assert.equal(new URL(url).origin, origin, `expected loopback URL: ${url}`)
    return fetch(url, { headers, signal: timeout() })
  }
  return { host, client, gets, scripts, stageFor, settings, read, origin, cacheDir: dir }
}

test('production host: two connections isolate owners; three scripts race, losers cancel, and playback uses the growing cache', async (t) => {
  const env = await fixture(t)
  const a = env.client(), b = env.client()
  const next = track('next')
  const counts = () => Object.fromEntries(names.map((name) => [name, env.gets.filter((r) => r.candidate === name).length]))
  a.set([next])
  await until(() => env.gets.length === 3, 'all three authorized candidates should start')
  assert.equal(b.status(next), 'idle', 'connection B must not see connection A owner state')
  b.set([]) // Same literal owner in a separate client must not purge A's work.
  assert.notEqual(a.status(next), 'idle')
  await delay(30)
  assert.ok(env.gets.every((r) => !r.closed), 'clearing B queue must not cancel A downloads')
  env.stageFor('next').first.open()
  await until(() => a.status(next) === 'buffering', 'winner should be exposed before upstream completes')
  // Observe bytes on disk, not merely the upstream socket write, before switching to next.
  const { readdir, stat } = await import('node:fs/promises')
  await until(async () => {
    const dir = join(env.cacheDir, 'proxy/shared')
    const files = await readdir(dir)
    return (await Promise.all(files.map((file) => stat(join(dir, file))))).some(({ size }) => size >= firstBytes)
  }, 'winner prefix must be persisted while tail is gated')
  const result = await a.play(next, 'switch-next')
  assert.equal(result.quality, '128k')
  const response = await env.read(result.url)
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const head = await reader.read()
  assert.ok(head.value?.length >= 12, 'host must stream audio before the upstream tail is released')
  assert.deepEqual(Buffer.from(head.value), fixtureAudio.subarray(0, head.value.length))
  assert.equal(result.traceId, 'switch-next')
  await until(() => env.gets.filter((r) => r.candidate !== 'a' && r.closed).length === 2, 'both loser HTTP requests must be cancelled')
  assert.deepEqual(counts(), { a: 1, b: 1, c: 1 })
  assert.deepEqual(env.scripts.map((r) => r.extensionId).sort(), names)
  env.stageFor('next').tail.open()
  const chunks = [Buffer.from(head.value)]
  for (let chunk; !(chunk = await reader.read()).done;) chunks.push(Buffer.from(chunk.value))
  assert.deepEqual(Buffer.concat(chunks), fixtureAudio)
  await until(() => a.status(next) === 'ready', 'winner cache must complete')
  const warm = await a.play(next, 'warm-next')
  assert.equal(warm.isFromCache, true)
  assert.equal(warm.url, result.url)
  const summary = env.host.sourceDiagnostics.summary()
  assert.deepEqual(summary.cache, { hits: 2, misses: 0, requests: 2, cold: 0, warm: 1, partial: 1, predicted: 2 })
  assert.deepEqual(summary.sources.map(s => s.winners).sort(), [0, 0, 1])
  assert.equal(summary.firstByte.samples, 1)
  const range = await env.read(warm.url, { Range: 'bytes=0-43' })
  assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), fixtureAudio.subarray(0, 44))
  assert.deepEqual(counts(), { a: 1, b: 1, c: 1 }, 'switch + warm playback must not re-GET a source')
})

test('production host: flags off preserve legacy playback without background GETs or source racing', async (t) => {
  const env = await fixture(t)
  env.settings['player.audioPrefetch'] = env.settings['player.sourceRacing'] = false
  const a = env.client(), next = track('legacy')
  a.set([next])
  await delay(30)
  assert.equal(a.status(next), 'idle')
  assert.deepEqual(env.scripts, [])
  assert.deepEqual(env.gets, [])
  const result = await a.play(next, 'legacy-trace')
  assert.equal(env.host.sourceDiagnostics.summary().cache.requests, 0)
  assert.equal(env.host.sourceDiagnostics.summary().sources.length, 0)
  assert.equal(result.traceId, 'legacy-trace')
  assert.equal(result.url, `${env.origin}/fixture/legacy/a`)
  assert.deepEqual(env.scripts, [{ id: 'legacy', extensionId: 'a' }])
  env.stageFor('legacy').first.open()
  env.stageFor('legacy').tail.open()
  const response = await env.read(result.url)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixtureAudio)
  assert.equal(env.gets.length, 1)
})

test('leaving the only prediction owner aborts the unfinished winner GET', async (t) => {
  const env = await fixture(t)
  const tab = env.client(), song = track('abandoned')
  tab.set([song])
  await until(() => env.gets.length === 3, 'expected three upstream connections')
  env.stageFor(song.id).first.open()
  await until(() => tab.status(song) === 'buffering', 'winner must have a growing file')
  tab.set([])
  await until(() => env.gets.every(request => request.closed), 'all abandoned requests must close')
  assert.equal(env.gets.some(request => request.complete), false)
  assert.equal(tab.status(song), 'idle')
})

test('production scoring persists terminal outcomes and excludes cooled candidates after reopening app data', async (t) => {
  const env = await fixture(t)
  const { host } = env
  const appData = join(env.cacheDir, 'app-data')
  assert.equal(typeof host.initSourceScores, 'function')
  await host.initSourceScores(appData)
  const resolve = (id) => host.prepareMusicUrl({ musicInfo: track(id), quality: '128k' })
  const result = resolve('scoring')
  await until(() => host.sourceDiagnostics.snapshot().events.some(e => e.stage === 'error'), '403 audio must not win')
  env.stageFor('scoring').first.open(); env.stageFor('scoring').tail.open()
  await (await result).completed
  const store = await host.getSourceScores()
  await store.flush()
  await host.initSourceScores(appData)
  const restored = await host.getSourceScores()
  const stats = extensionId => restored.get({ extensionId, sourceId: source, platform: source, quality: '128k' })
  assert.equal(stats('a').successes, 1)
  assert.equal(stats('b').canceled, 1)
  assert.equal(stats('b').failures, 0)
  assert.equal(stats('c').failures, 1)
  const next = resolve('second')
  env.stageFor('second').first.open(); env.stageFor('second').tail.open()
  await (await next).completed
  assert.deepEqual(env.scripts.filter(s => s.id === 'second').map(s => s.extensionId).sort(), ['a', 'b'])
  assert.ok(env.scripts.every(s => s.scriptId === `script-${s.extensionId}`), 'racing must call the targeted script resolver')
  assert.ok(!JSON.stringify(host.sourceDiagnostics.snapshot()).includes(env.origin))
  await restored.flush()
})

test('truncated winner stream counts once as interrupted, not successful or canceled', async (t) => {
  const env = await fixture(t)
  const { host } = env
  const tail = gate()
  const fetcher = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!String(url).endsWith('/interrupted/a')) return fetcher(url, options)
    let head = true
    return new Response(new ReadableStream({ async pull(controller) {
      if (head) { head = false; controller.enqueue(fixtureAudio.subarray(0, firstBytes)); return }
      await tail.wait
      controller.error(new Error('upstream disconnected'))
    } }), { headers: { 'Content-Type': 'audio/wav' } })
  })
  const media = await host.prepareMusicUrl({ musicInfo: track('interrupted'), quality: '128k' })
  tail.open()
  await assert.rejects(media.completed)
  const stats = (await host.getSourceScores()).get({ extensionId: 'a', sourceId: source, platform: source, quality: '128k' })
  assert.equal(host.sourceDiagnostics.summary().interruptions, 1)
  assert.equal(stats.interruptions, 1)
  assert.equal(stats.attempts, 1)
  assert.equal(stats.successes, 0)
  assert.equal(stats.canceled, 0)
})

 test('foreground cold play then warm replay counts one miss and one hit, not prediction', async t => {
  const env = await fixture(t), tab = env.client(), song = track('cache-counts')
  env.stageFor(song.id).first.open(); env.stageFor(song.id).tail.open()
  await tab.play(song, 'cold')
  await until(() => tab.status(song) === 'ready', 'cache completes')
  await tab.play(song, 'warm')
  assert.deepEqual(env.host.sourceDiagnostics.summary().cache, { requests: 2, hits: 1, misses: 1, cold: 1, warm: 1, partial: 0, predicted: 0 })
})
