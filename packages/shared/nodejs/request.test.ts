import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'

const GLOBAL_DISPATCHER_SYMBOL = Symbol.for('undici.globalDispatcher.1')

test('importing @koda/nodejs/request does not mutate Node global undici dispatcher', async () => {
  const before = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER_SYMBOL]
  const mod = await import('./request.ts')
  const afterImport = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER_SYMBOL]
  assert.strictEqual(afterImport, before)

  mod.setProxy('http://127.0.0.1:65530')
  assert.strictEqual((globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER_SYMBOL], before)

  mod.setProxy(undefined)
  assert.strictEqual((globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER_SYMBOL], before)
})

test('request() handles JSON, redirects, and verifyResource while keeping globalThis.fetch intact', async (t) => {
  const { request, verifyResourceBoolean } = await import('./request.ts')
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/json' }).end()
      return
    }
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, range: req.headers.range ?? null }))
      return
    }
    res.writeHead(404).end('not found')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`

  const res = await request<{ ok: boolean }>(`${origin}/redirect`, { retryNum: 0 })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { ok: true, range: null })
  assert.ok(res.history.some((u) => u.endsWith('/json')))

  assert.equal(await verifyResourceBoolean(`${origin}/json`), true)
  assert.equal(await verifyResourceBoolean(`${origin}/missing`), false)

  const nativeResp = await fetch(`${origin}/json`)
  assert.equal(nativeResp.status, 200)
  assert.deepEqual(await nativeResp.json(), { ok: true, range: null })
})
