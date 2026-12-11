import test from 'node:test'
import assert from 'node:assert/strict'
import Koa from 'koa'
import http from 'node:http'
import { once } from 'node:events'
import { guestRoutes } from './router.ts'

async function fixture(t, handle) {
  const app = new Koa()
  app.use(guestRoutes(handle, { page: 'guest:__DEVICE_KEY__', script: 'script', style: 'css' }, 'device-id'))
  app.use(ctx => { ctx.body = 'original' })
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  return 'http://127.0.0.1:' + server.address().port
}
test('fresh root, device renderer, guest-only raw request and same-origin assets', async t => {
  let seen, signal
  const url = await fixture(t, async (method, raw, s) => { seen = raw; signal = s; return Response.json([]) })
  assert.equal(await (await fetch(url)).text(), 'guest:device-id')
  assert.equal(await (await fetch(url + '/?device=1')).text(), 'original')
  assert.equal(await (await fetch(url + '/guest/player.js')).text(), 'script')
  await (await fetch(url + '/guest/search?q=a&q=b&source=test')).text()
  assert.equal(seen, '/guest/search?q=a&q=b&source=test')
  assert.equal(signal.aborted, false)
  assert.equal((await fetch(url + '/guest/search', { method: 'POST' })).status, 405)
})
test('disconnect cancels provider work; normal request completion does not', { timeout: 3000 }, async t => {
  const entered = Promise.withResolvers(), aborted = Promise.withResolvers()
  const url = await fixture(t, async (_method, _target, signal) => {
    entered.resolve(); await once(signal, 'abort'); aborted.resolve(); return new Response(null)
  })
  const req = http.get(url + '/guest/search'); req.on('error', () => {})
  await entered.promise; req.destroy(); await aborted.promise
})
test('the adapter limits simultaneous work and hides provider errors', async t => {
  let n = 0
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  const url = await fixture(t, async () => { if (++n === 4) entered.resolve(); await release.promise; throw Error('sensitive data') })
  const calls = Array.from({ length: 4 }, () => fetch(url + '/guest/search'))
  await entered.promise
  assert.equal((await fetch(url + '/guest/search')).status, 429)
  release.resolve()
  for (const r of await Promise.all(calls)) { assert.equal(r.status, 502); assert.equal(await r.text(), '') }
})
