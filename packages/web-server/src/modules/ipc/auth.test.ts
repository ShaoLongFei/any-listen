import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'

import { parseRawIpcJsonFrame } from '@koda/app/utils/boundarySchemas'
import { IPC_CLOSE_CODE, WS_AUTH_PROTOCOL_PREFIX, WS_IPC_PROTOCOL } from '@koda/common/constants'
import Router from '@koa/router'
import Koa from 'koa'
import WebSocket, { WebSocketServer } from 'ws'

import {
  createAuthHandlers,
  extractBearerToken,
  extractWsProtocolToken,
  hasDisallowedQueryToken,
  selectWsSubprotocol,
  type AuthFailureStore,
} from './authCore'
import { selectAuthPath } from './pairingPolicy'

const createMemoryFailureStore = (): AuthFailureStore => {
  const map = new Map<string, unknown>()
  return {
    get: <T>(key: string) => map.get(key) as T | undefined,
    set: (key: string, value: unknown) => {
      map.set(key, value)
    },
    has: (key: string) => map.has(key),
    delete: (key: string) => map.delete(key),
  }
}

test('pairing proof always selects passwordless pairing even when password is unset', () => {
  assert.equal(selectAuthPath('', true), 'pairing')
})

test('pairing proof ignores configured server password and selects passwordless pairing', () => {
  assert.equal(selectAuthPath('configured-password', true), 'pairing')
})

test('existing token requests verify token in either password configuration', () => {
  for (const password of ['', 'configured-password']) assert.equal(selectAuthPath(password, false), 'token')
})

test('extractBearerToken, extractWsProtocolToken, hasDisallowedQueryToken, and selectWsSubprotocol enforce protocol rules', () => {
  assert.equal(extractBearerToken({ authorization: 'Bearer tok.abc.def' }), 'tok.abc.def')
  assert.equal(extractBearerToken({ authorization: 'Basic abc' }), null)
  assert.equal(extractBearerToken({}), null)

  assert.equal(
    extractWsProtocolToken({
      'sec-websocket-protocol': `${WS_IPC_PROTOCOL}, ${WS_AUTH_PROTOCOL_PREFIX}jwt.part1.part2`,
    }),
    'jwt.part1.part2'
  )
  // Must require koda-ipc.v1 alongside koda-auth.<token>
  assert.equal(
    extractWsProtocolToken({
      'sec-websocket-protocol': `${WS_AUTH_PROTOCOL_PREFIX}jwt.part1.part2`,
    }),
    null
  )

  assert.equal(hasDisallowedQueryToken('/?t=main&m=secret'), true)
  assert.equal(hasDisallowedQueryToken('/?t=main&token=secret'), true)
  assert.equal(hasDisallowedQueryToken('/?t=main'), false)

  // Server MUST echo only koda-ipc.v1 and never echo koda-auth.<token>
  assert.equal(
    selectWsSubprotocol(new Set([WS_IPC_PROTOCOL, `${WS_AUTH_PROTOCOL_PREFIX}secret-jwt`])),
    WS_IPC_PROTOCOL
  )
  assert.equal(selectWsSubprotocol(new Set([`${WS_AUTH_PROTOCOL_PREFIX}secret-jwt`])), false)
})

test('POST /api/auth/session + Sec-WebSocket-Protocol WS auth + parseRawIpcJsonFrame end-to-end', async (t) => {
  const clients = new Map<string, Koda.LoginDevice>()
  const failureStore = createMemoryFailureStore()
  const secret = 'test-signing-secret-phase2-wave-a'

  const { authSession, authConnect } = createAuthHandlers({
    failureStore,
    getTokenSecret: () => secret,
    getServerId: () => 'srv-test-1',
    getServerName: () => 'Koda Test',
    checkClientInfo: (clientId) => clients.has(clientId),
    createClientInfo: (_ctx, accountId) => ({
      clientId: randomUUID(),
      accountId,
      timestamp: Date.now(),
      ip: '127.0.0.1',
      lastActive: Date.now(),
      userAgent: 'TestAgent/1.0',
    }),
    saveClientInfo: (info) => {
      clients.set(info.clientId, info)
    },
    updateLastActive: (clientId, ip, userAgent) => {
      const existing = clients.get(clientId)
      if (existing) {
        existing.ip = ip
        existing.lastActive = Date.now()
        existing.userAgent = userAgent
      }
    },
    getRequestIp: (req) => req.socket.remoteAddress ?? '127.0.0.1',
  })

  const app = new Koa()
  app.use(async (ctx, next) => {
    const reqCtx = ctx as unknown as Koda.RequestContext
    reqCtx.userIp = '127.0.0.1'
    reqCtx.now = Date.now()
    await next()
  })
  const router = new Router()
  router.post('/api/auth/session', async (ctx) => {
    await authSession(ctx as unknown as Koda.RequestContext, '')
  })
  app.use(router.routes())

  const server = http.createServer(app.callback())
  const receivedFrames: unknown[] = []
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: selectWsSubprotocol,
  })
  wss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8')
      const validated = parseRawIpcJsonFrame(text)
      if (!validated.ok) {
        socket.close(IPC_CLOSE_CODE.failed)
        return
      }
      receivedFrames.push(validated.value)
      socket.send(JSON.stringify({ accepted: true }))
    })
  })

  server.on('upgrade', (req, socket, head) => {
    authConnect(req)
      .then(() => {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req)
        })
      })
      .catch(() => {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
        socket.destroy()
      })
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    for (const ws of wss.clients) ws.terminate()
    await new Promise<void>((resolve) => wss.close(() => resolve()))
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const port = (server.address() as AddressInfo).port
  const httpBase = `http://127.0.0.1:${port}`
  const wsBase = `ws://127.0.0.1:${port}`

  // 1. Legacy /api/ipc/ah route is completely gone (404)
  const legacyRes = await fetch(`${httpBase}/api/ipc/ah`, { method: 'GET' })
  assert.equal(legacyRes.status, 404)

  // 2. Unauthenticated POST /api/auth/session returns 401 JSON
  const unauthRes = await fetch(`${httpBase}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'verify' }),
  })
  assert.equal(unauthRes.status, 401)
  const unauthJson = (await unauthRes.json()) as { ok: boolean }
  assert.equal(unauthJson.ok, false)

  // 3. Malformed JSON returns 400 JSON
  const badJsonRes = await fetch(`${httpBase}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  })
  assert.equal(badJsonRes.status, 400)

  // 4. Pair device via JSON POST /api/auth/session
  const pairRes = await fetch(`${httpBase}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'pair', deviceId: 'dev_wave_a_01' }),
  })
  assert.equal(pairRes.status, 200)
  const pairJson = (await pairRes.json()) as {
    ok: boolean
    token: string
    serverId: string
    serverName: string
    clientId: string
    accountId: string
  }
  assert.equal(pairJson.ok, true)
  assert.equal(pairJson.serverId, 'srv-test-1')
  assert.equal(pairJson.accountId, 'dev_wave_a_01')
  assert.ok(pairJson.token.length > 20)

  // 5. Verify session via Authorization: Bearer
  const verifyRes = await fetch(`${httpBase}/api/auth/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${pairJson.token}`,
    },
    body: JSON.stringify({ mode: 'verify' }),
  })
  assert.equal(verifyRes.status, 200)
  const verifyJson = (await verifyRes.json()) as { ok: boolean; clientId: string; accountId: string }
  assert.equal(verifyJson.ok, true)
  assert.equal(verifyJson.clientId, pairJson.clientId)
  assert.equal(verifyJson.accountId, 'dev_wave_a_01')

  // 6. Reject WS upgrade with legacy ?m=<token> query param even with valid token
  const expectWsReject = (url: string, protocols?: string[]) =>
    new Promise<number>((resolve, reject) => {
      const ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url)
      ws.once('open', () => {
        ws.close()
        reject(new Error(`Expected WebSocket rejection for ${url}`))
      })
      ws.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0)
      })
      ws.once('error', () => {
        // handled via unexpected-response
      })
    })

  assert.equal(
    await expectWsReject(`${wsBase}/?t=main&m=${encodeURIComponent(pairJson.token)}`, [
      WS_IPC_PROTOCOL,
      `${WS_AUTH_PROTOCOL_PREFIX}${pairJson.token}`,
    ]),
    401
  )

  // 7. Reject WS upgrade with invalid token or missing subprotocol
  assert.equal(
    await expectWsReject(`${wsBase}/?t=main`, [WS_IPC_PROTOCOL, `${WS_AUTH_PROTOCOL_PREFIX}invalid.jwt.token`]),
    401
  )
  assert.equal(await expectWsReject(`${wsBase}/?t=main`), 401)

  // 8. Valid WS upgrade via Sec-WebSocket-Protocol echoes ONLY koda-ipc.v1 (never the token)
  const ws = new WebSocket(`${wsBase}/?t=main`, [
    WS_IPC_PROTOCOL,
    `${WS_AUTH_PROTOCOL_PREFIX}${pairJson.token}`,
  ])
  await once(ws, 'open')
  assert.equal(ws.protocol, WS_IPC_PROTOCOL)

  // 9. Valid IPC JSON frame is accepted
  const ackPromise = once(ws, 'message')
  ws.send(JSON.stringify([0, 'call-1', ['ping'], [], []]))
  const [ackBuf] = await ackPromise
  assert.deepEqual(JSON.parse(ackBuf.toString()), { accepted: true })
  assert.equal(receivedFrames.length, 1)

  // 10. Prototype-polluting IPC frame closes WebSocket cleanly with IPC_CLOSE_CODE.failed
  const closePromise = once(ws, 'close')
  ws.send(JSON.stringify([0, 'call-2', ['__proto__'], [], []]))
  const [closeCode] = await closePromise
  assert.equal(closeCode, IPC_CLOSE_CODE.failed)
})
