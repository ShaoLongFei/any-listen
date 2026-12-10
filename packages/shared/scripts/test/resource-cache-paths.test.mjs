import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const audio = Buffer.from('RIFFxxxxWAVEcontrolled-fixture-bytes')
const song = { id: 'queue-item', name: 'fixture', isLocal: false, meta: { source: 'fixture', musicId: 'one' } }
const { outputFiles: [bundle] } = await build({
  stdin: { resolveDir: root, contents: `export { initCommon } from './packages/shared/app/common';
    export { initService } from './packages/shared/app/modules/resources/shared';
    export * from './packages/shared/app/modules/resources/prepareHost';
    export { getSourceScores } from './packages/shared/app/modules/resources/sourceScoreStore';
    export { getMusicUrl } from './packages/shared/app/modules/resources/musicUrl';
    export { initProxyServer, proxyRequest, proxyServerState } from './packages/shared/app/modules/proxyServer'` },
  bundle: true, write: false, platform: 'node', format: 'cjs', define: { 'import.meta.env': '{}' },
})
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await delay(10) }
  assert.fail('expected state was not reached')
}
async function fixture(t, racing = true) {
  const dir = await mkdtemp(join(tmpdir(), 'resource-paths-'))
  t.after(() => { assert.equal(dirname(dir), tmpdir().replace(/\/$/, '')); return rm(dir, { recursive: true }) })
  const count = { gets: 0, resolutions: 0, races: 0, fallback: 0 }
  let candidateVersion = 'v1'
  let invalid = false
  let finish
  const tail = new Promise(resolve => { finish = resolve })
  const server = createServer(async (_req, res) => {
    count.gets++
    if (invalid) return res.writeHead(415).end()
    res.writeHead(200, { 'content-type': 'audio/wav' }); res.write(audio.subarray(0, 15)); await tail; res.end(audio.subarray(15))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { finish(); server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const virtual = 'al-ps-host:/proxy/webdav.wav'
  async function start(pool) {
    const calls = []
    const module = { exports: {} }; new Function('module', 'exports', 'require', bundle.text)(module, module.exports, require)
    const h = module.exports
    const settings = { 'player.playQuality': '320k', 'player.audioPrefetch': true, 'player.sourceRacing': racing }
    h.initCommon({ getSettings: () => settings, logger: console }); await h.initProxyServer(origin, '/proxy', dir)
    await h.initService({ getResourceList: async () => ({ resources: { musicUrl: ['webdav', 'fixture'].map(id => ({ id, extensionId: id })) } }),
      getEnabledMusicUrlCandidates: async () => (pool ?? [{ scriptId: 'script' }]).map(c => ({ extensionId: 'fixture', sourceId: 'fixture', extensionVersion: candidateVersion, sourceScriptId: c.scriptId, ...c })),
      resolveMusicUrlByScriptId: async ({ scriptId, quality, type }) => { count.races++; calls.push([scriptId, quality, type]); return { url: origin, quality: pool ? quality : '128k', contentVersion: 'v1' } },
      resourceAction: async (_action, { source }) => { count.resolutions++; return { url: source === 'webdav' ? virtual : origin, quality: '128k' } },
    })
    const client = () => {
      let close; const scope = h.preparationSession({}, fn => { close = fn })
      return { close, set: s => h.setSessionPrefetch(scope, 'queue', [s]), status: s => h.sessionPreparation(scope, s),
        play: (s, extra) => h.sessionMusicUrl(scope, { musicInfo: s, ...extra }, async info => { count.fallback++; return info.musicInfo.isLocal ? { url: '/local/media', quality: 'wav' } : h.getMusicUrl(info) }) }
    }
    async function read(url, range) {
      assert.ok(url.startsWith('al-ps-host:/proxy/'), `expected shared media, got ${url}`)
      const result = await h.proxyRequest(url.split('/').at(-1), range ? { range } : {})
      assert.equal(result.statusCode, range ? 206 : 200)
      const chunks = []; for await (const chunk of result.body) chunks.push(chunk)
      return Buffer.concat(chunks)
    }
    return { client, read, calls, scores: h.getSourceScores, quota: size => h.proxyServerState.sharedCache.setQuota(size) }
  }
  return { start, finish, count, virtual, origin, upgrade: () => { candidateVersion = 'v2' }, invalidate: () => { invalid = true } }
}

test('prefetch alone downloads real media once, even without upstream Range support', async t => {
  const e = await fixture(t, false), h = await e.start(), a = h.client(); e.finish(); a.set(song)
  await until(() => a.status(song) === 'ready'); assert.equal(e.count.gets, 1)
  const result = await a.play(song); assert.equal(result.quality, '128k'); assert.deepEqual(await h.read(result.url, 'bytes=2-9'), audio.subarray(2, 10))
  assert.deepEqual(e.count, { gets: 1, resolutions: 1, races: 0, fallback: 0 })
})

test('fresh host recovers completed bytes and downgraded quality without any resolver or upstream GET', async t => {
  const e = await fixture(t), first = await e.start(), a = first.client(); e.finish(); a.set(song)
  await until(() => a.status(song) === 'ready'); a.close(); const before = { ...e.count }
  const fresh = await e.start(), b = fresh.client(), result = await b.play(song)
  assert.deepEqual(await fresh.read(result.url), audio); assert.deepEqual(e.count, before)
  assert.equal(result.isFromCache, true); assert.equal(result.quality, '128k')
  const refreshed = await b.play(song, { isRefresh: true, traceId: 'retry' }); assert.equal(refreshed.traceId, 'retry'); assert.equal(refreshed.url, e.origin)
})

test('two socket owners share one gated HTTP GET; disconnecting one preserves the other reader', async t => {
  const e = await fixture(t), h = await e.start(), a = h.client(), b = h.client(); a.set(song)
  const result = await b.play({ ...song, id: 'other-list-item' }); await until(() => a.status(song) === 'buffering')
  assert.equal(e.count.gets, 1); assert.equal(e.count.races, 1); a.close(); assert.equal(a.status(song), 'idle')
  e.finish(); assert.deepEqual(await h.read(result.url), audio); assert.equal(e.count.gets, 1); b.close()
})

test('WebDAV virtual URLs and local files stay on the original host path, not fake-ready predictions', async t => {
  const e = await fixture(t, false), h = await e.start(), a = h.client()
  const dav = { ...song, meta: { source: 'webdav', musicId: 'dav' } }; a.set(dav)
  await delay(30); assert.equal(a.status(dav), 'idle'); assert.equal((await a.play(dav)).url, e.virtual)
  assert.deepEqual(e.count, { gets: 0, resolutions: 1, races: 0, fallback: 1 })
})


test('fallback preserves local URL, trace and unsupported online URL without a second race', async t => {
  const e = await fixture(t), h = await e.start(), a = h.client()
  const local = { ...song, isLocal: true, meta: { musicId: 'disk', filePath: '/fixture' } }
  a.set(local); assert.equal(a.status(local), 'idle'); assert.equal((await a.play(local)).url, '/local/media')
  e.invalidate()
  const direct = await a.play(song, { traceId: 'direct' })
  assert.equal(direct.traceId, 'direct'); assert.equal(direct.url, e.origin)
  assert.deepEqual(e.count, { gets: 1, races: 1, resolutions: 1, fallback: 2 })
})

test('evicted foreground media is not returned as a hit and cache refills once', async t => {
  const e = await fixture(t), h = await e.start(), a = h.client(); e.finish(); a.set(song)
  await until(() => a.status(song) === 'ready')
  await h.quota(0); assert.equal(a.status(song), 'idle'); await h.quota(1024)
  const next = await a.play(song); assert.deepEqual(await h.read(next.url), audio); assert.equal(next.isFromCache, false); assert.equal(e.count.gets, 2)
})

test('a changed source extension version cannot hit the old disk winner after restart', async t => {
  const e = await fixture(t), h = await e.start(), a = h.client(); e.finish(); a.set(song)
  await until(() => a.status(song) === 'ready'); a.close(); e.upgrade()
  const fresh = await e.start(), b = fresh.client(); const changed = await b.play(song)
  assert.deepEqual(await fresh.read(changed.url), audio); assert.equal(e.count.gets, 2)
})

for (const [name, pool, expected, actualQuality, actualType] of [
  ['exact target does not invite a lower tier', [{ scriptId: 'low', qualities: ['320k'] }, { scriptId: 'exact', qualities: ['flac'] }], 'exact', 'flac', 'flac'],
  ['closest supported lower tier wins alone', [{ scriptId: 'low', qualities: ['128k'] }, { scriptId: 'nearest', qualities: ['wav'] }], 'nearest', 'wav', 'wav'],
  ['undeclared capabilities remain eligible at target', [{ scriptId: 'old' }, { scriptId: 'low', qualities: ['192k'] }], 'old', 'flac', 'flac'],
]) test(`quality selection: ${name}`, async t => {
  const env = await fixture(t), host = await env.start(pool); env.finish()
  const result = await host.client().play(song, { quality: 'flac' }); await host.read(result.url)
  assert.deepEqual(host.calls, [[expected, actualQuality, actualType]]); assert.equal(result.quality, actualQuality)
  const scores = await host.scores()
  const stats = quality => scores.get({ extensionId: 'fixture', sourceId: expected, platform: 'fixture', quality })
  await until(() => stats(actualQuality)?.successes === 1)
  if (actualQuality !== 'flac') assert.equal(stats('flac')?.attempts ?? 0, 0)
})
