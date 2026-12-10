// WEB_BUILD_DIR: already-built release; PLAYWRIGHT_PATH: optional local installation.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { makeWav } from './playback-fixture.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const base = await realpath(tmpdir()), dir = await mkdtemp(path.join(base, 'anylisten-ws-'))
const data = path.join(dir, 'data'), release = path.join(dir, 'release'), password = randomUUID()
const ids = ['fixture-a', 'fixture-b', 'fixture-c'], prefix = 16384, wav = makeWav(1)
const track = id => ({ id, name: id, singer: 'Fixture', isLocal: false, meta: { source: 'kw', musicId: id, qualitys: { '128k': {} } } })
const requests = [], streams = new Map()
async function until(check, label, ms = 10000) {
  const end = Date.now() + ms
  do { if (await check()) return; await delay(25) } while (Date.now() < end)
  throw Error(`Timed out: ${label}; fixture requests: ${JSON.stringify(requests)}`)
}
const upstream = createServer((req, res) => {
  const [, song, id] = req.url.split('/')
  if (!ids.includes(id) || !['next', 'legacy'].includes(song) || req.method !== 'GET') return res.writeHead(404).end()
  const record = { song, id, range: req.headers.range ?? null, closed: false }
  requests.push(record)
  res.on('close', () => { record.closed = true })
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'audio/wav')
  if (record.range === 'bytes=0-1') return res.writeHead(206, { 'Content-Range': `bytes 0-1/${wav.length}` }).end(wav.subarray(0, 2))
  if (song === 'legacy') return res.end(wav)
  streams.set(id, res)
})
let child, browser
try {
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${upstream.address().port}`
  await cp(process.env.WEB_BUILD_DIR || new URL('../../../../build/', import.meta.url), release, { recursive: true })
  const loader = path.join(data, 'app/extension/datas/lx-api-source-loader')
  await mkdir(path.join(loader, 'storage/scripts'), { recursive: true })
  for (const id of ids) await writeFile(path.join(loader, 'storage/scripts', id), `
    lx.on(lx.EVENT_NAMES.request, async ({action, info}) => {
      if (action !== 'musicUrl') throw Error('Unexpected action');
      return ${JSON.stringify(origin)} + '/' + info.musicInfo.songmid + '/${id}'
    });
    lx.send(lx.EVENT_NAMES.inited, {sources:{kw:{type:'music',qualitys:['128k']}}});`)
  await writeFile(path.join(loader, 'configuration.json'), JSON.stringify({ enabledScripts: ids,
    importedScriptSources: ids.map(id => ({ id, name: id, fileName: `${id}.js`, sources: { kw: ['128k'] } })) }))
  const reserve = createServer().listen(0, '127.0.0.1'); await once(reserve, 'listening')
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve))
  const app = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, ['--require', fileURLToPath(new URL('./web-socket-prefetch-local.cjs', import.meta.url)), path.join(release, 'index.cjs')], {
    cwd: release, env: { PATH: process.env.PATH, HOME: dir, DATA_PATH: data, LOGIN_PWD: password, BIND_IP: '127.0.0.1', PORT: String(port) }, stdio: 'ignore',
  })
  await until(async () => {
    assert.equal(child.exitCode, null, 'private host exited')
    return fetch(app).then(r => r.ok, () => false)
  }, 'private host startup', 25000)
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const page = await browser.newPage({ locale: 'en-US', serviceWorkers: 'block' })
  await page.route('**/*', route => new URL(route.request().url()).origin === app ? route.continue() : route.abort())
  let frames = 0
  page.on('websocket', socket => { if (new URL(socket.url()).host === new URL(app).host) socket.on('framesent', () => frames++) })
  await page.addInitScript(() => {
    Object.defineProperty(window, '__anylisten_ipc_init__', { configurable: true, set(connect) {
      Object.defineProperty(window, '__anylisten_ipc_init__', { configurable: true, value: args => connect({ ...args,
        onConnected(ipc) { window.fixtureIPC = ipc; args.onConnected(ipc) },
      }) })
    } })
  })
  await page.goto(app)
  await page.getByRole('textbox', { name: 'Enter login password' }).fill(password)
  await page.getByRole('button', { name: 'submit' }).click()
  await page.waitForFunction(() => !!window.fixtureIPC)
  const call = (method, ...args) => page.evaluate(([method, args]) => window.fixtureIPC[method](...args), [method, args])
  const settings = async enabled => {
    const flags = { 'player.audioPrefetch': enabled, 'player.sourceRacing': enabled, 'player.playQuality': '128k' }
    await call('setSetting', flags)
    const actual = await call('getSetting')
    for (const [key, value] of Object.entries(flags)) assert.equal(actual[key], value)
  }
  const loaderId = 'lx-api-source-loader'
  const extensions = await call('getExtensionList')
  const installed = extensions.find(extension => extension.id === loaderId)
  assert.ok(installed?.enabled && installed.loaded && !installed.internal, 'external ALIX Loader must be enabled and loaded')
  if (extensions.some(extension => extension.id === 'online-metadata' && extension.enabled)) await call('disableExtension', 'online-metadata')
  const config = await call('getExtensionConfigValues', loaderId, ['enabledScripts'])
  assert.deepEqual(config.enabledScripts, ids, 'only synthetic LX scripts may be enabled')
  const resources = await call('getResourceList')
  console.log(JSON.stringify({ loaderLoaded: installed.loaded, scripts: config.enabledScripts.length, kwMusicUrl: resources.resources.musicUrl.filter(r => r.id === 'kw').length }))
  const next = track('next'), legacy = track('legacy'), before = frames
  await settings(false)
  await call('setAudioPrefetch', 'queue', [legacy]); await delay(250)
  assert.equal(await call('getAudioPreparation', legacy), 'idle'); assert.equal(requests.length, 0)
  const cold = await call('getMusicUrl', { musicInfo: legacy, traceId: 'legacy' })
  assert.equal(cold.traceId, 'legacy'); assert.equal(cold.isFromCache, false)
  const coldMedia = new URL(cold.url.replace(/^al-ps-host:/, app), app)
  assert.ok([app, origin].includes(coldMedia.origin), 'legacy media must resolve locally')
  assert.deepEqual(Buffer.from(await (await fetch(coldMedia, { signal: AbortSignal.timeout(5000) })).arrayBuffer()), wav)
  const old = requests.filter(r => r.song === 'legacy'); assert.ok(old.every(r => r.id === ids[0]))
  assert.equal(old.filter(r => !r.range).length, 1)
  console.log(JSON.stringify({ flagsOff: true, backgroundGets: 0, playbackGets: old.length }))
  await settings(true)
  await call('setAudioPrefetch', 'queue', [next])
  await until(() => streams.size === 3, 'three distinct script media GETs')
  const winner = streams.get(ids[0]); winner.writeHead(200, { 'Content-Length': wav.length }); winner.write(wav.subarray(0, prefix))
  await until(async () => (await call('getAudioPreparation', next)) === 'buffering', 'buffering')
  const result = await call('getMusicUrl', { musicInfo: next, traceId: 'switch-next' })
  assert.equal(result.traceId, 'switch-next'); assert.equal(result.isFromCache, false)
  const media = new URL(result.url.replace(/^al-ps-host:/, app), app)
  assert.equal(media.origin, app); assert.match(media.pathname, /^\/api\/p_static\/(?:[a-f0-9]{64}|[a-f0-9]{32}\.128k\.[a-f0-9]{32})\.wav$/)
  const head = Buffer.from(await page.evaluate(async url => {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
    if (res.status !== 200) throw Error(`Unexpected cache status ${res.status}`)
    const reader = window.fixtureReader = res.body.getReader()
    return Array.from((await reader.read()).value)
  }, media.href))
  assert.ok(head.length > 0 && head.length <= prefix); assert.deepEqual(head, wav.subarray(0, head.length))
  await until(() => requests.filter(r => r.id !== ids[0] && !r.range && r.closed).length === 2, 'both losers canceled')
  winner.end(wav.subarray(prefix))
  const tail = await page.evaluate(async () => {
    const chunks = []
    for (let chunk; !(chunk = await window.fixtureReader.read()).done;) chunks.push(Array.from(chunk.value))
    return chunks.flat()
  })
  assert.deepEqual(Buffer.concat([head, Buffer.from(tail)]), wav)
  await until(async () => (await call('getAudioPreparation', next)) === 'ready', 'cached completion')
  const warm = await call('getMusicUrl', { musicInfo: next, traceId: 'warm' })
  assert.equal(warm.isFromCache, true); assert.equal(warm.url, result.url)
  const range = await fetch(media, { headers: { Range: 'bytes=0-43' } }); assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), wav.subarray(0, 44))
  assert.deepEqual(requests.filter(r => r.song === 'next').map(r => [r.id, r.range]).sort(), ids.map(id => [id, null]), 'no probe GETs or switch-time re-downloads')
  assert.ok(frames > before)
  console.log(JSON.stringify({ socketFrames: frames - before, partialBytes: head.length, finalBytes: wav.length, warmRange: range.status, requests }))
} finally {
  await browser?.close()
  if (child && child.exitCode === null && child.signalCode === null) { const closed = once(child, 'close'); child.kill(); await closed }
  upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve))
  const resolved = await realpath(dir); assert.equal(path.dirname(resolved), base); assert.ok(path.basename(resolved).startsWith('anylisten-ws-'))
  await rm(resolved, { recursive: true })
}
