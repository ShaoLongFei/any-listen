import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { IPC_CODE, PROXY_URL_PATH } from '@koda/common/constants'
import Router from '@koa/router'
import Koa from 'koa'

import { createSharedMainHandlers } from '@koda/host-core/handlers'
import { createMockHostAdapter } from '@koda/host-core/adapter/mockAdapter'

import { checkAllowPathReal } from '../app/modules/fileSystem/pathGuard'
import { createExposeApp } from '../app/renderer/winMain/rendererEvent/app'
import { registerObservabilityRoutes } from '../modules/observability/routes'
import { writeJsonAtomic, writeJsonAtomicSync } from '../shared/atomicJson'
import { createCorsOriginHandler } from './cors'
import { SlidingWindowRateLimiter } from './rateLimiter'
import { registerSecurityMiddleware } from './security'
import {
  assertSafeProxyUrl,
  type DnsResolver,
  fetchSafeProxyStream,
  handleSafeProxyUrlRequest,
  isAllowedProxyExtension,
  isBlockedIp,
  isPrivateOrLocalClientIp,
  ProxyConcurrencyLimiter,
  type SafeProxyTransport,
  SsrfBlockedError,
} from './ssrfGuard'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const deployScriptPath = path.resolve(__dirname, '../../../shared/scripts/deploy-web-release.sh')

const createLocalRedirectTransport = (localPort: number): {
  transport: SafeProxyTransport
  calls: string[]
} => {
  const calls: string[] = []
  const transport: SafeProxyTransport = (target, headers, options) => {
    calls.push(target.url.href)
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: localPort,
          path: `${target.url.pathname}${target.url.search}`,
          method: 'GET',
          headers: {
            ...headers,
            'x-original-host': target.hostname,
          },
          timeout: options.timeoutMs,
          signal: options.signal,
        },
        (res) => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: res,
            destroy: () => {
              res.destroy()
              req.destroy()
            },
          })
        }
      )
      req.on('error', reject)
      req.end()
    })
  }
  return { transport, calls }
}

const readStreamText = async (stream: NodeJS.ReadableStream): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks).toString('utf8')
}

test('isBlockedIp blocks loopback, RFC1918, link-local, CGNAT, ULA, unspecified, and IPv4-mapped IPv6', () => {
  const blockedIps = [
    // Unspecified
    '0.0.0.0',
    '0.1.2.3',
    '::',
    '0:0:0:0:0:0:0:0',
    // Loopback
    '127.0.0.1',
    '127.0.0.2',
    '127.255.255.254',
    '::1',
    '0:0:0:0:0:0:0:1',
    '[::1]',
    // RFC 1918 private
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.0.1',
    '192.168.255.254',
    // Link-local & cloud metadata
    '169.254.169.254',
    '169.254.0.1',
    'fe80::1',
    'febf::1234',
    'fe80::1%eth0',
    // CGNAT (RFC 6598)
    '100.64.0.1',
    '100.127.255.254',
    // IPv6 ULA
    'fc00::1',
    'fd12:3456:789a::1',
    // IPv4-mapped IPv6 (dotted and hex forms)
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:7f00:0001',
    '0:0:0:0:0:ffff:169.254.169.254',
    '::ffff:10.0.0.1',
    '::ffff:172.16.0.1',
    '::ffff:192.168.1.1',
    '::ffff:100.64.0.1',
    '::ffff:0.0.0.0',
    '::ffff:93.184.216.34',
    // IPv4-compatible / NAT64 / 6to4 private / multicast / broadcast
    '::127.0.0.1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::169.254.169.254',
    '2002:7f00:0001::1',
    '224.0.0.1',
    '255.255.255.255',
    'ff02::1',
  ]

  for (const ip of blockedIps) {
    assert.equal(isBlockedIp(ip), true, `expected ${ip} to be blocked`)
  }

  const allowedIps = [
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.255.255',
    '172.32.0.1',
    '2606:2800:220:1:248:1893:25c8:1946',
    '2001:4860:4860::8888',
  ]

  for (const ip of allowedIps) {
    assert.equal(isBlockedIp(ip), false, `expected ${ip} to be allowed`)
  }
})

test('assertSafeProxyUrl blocks disallowed schemes, credentials, obfuscated IPs, and dual-record DNS bypasses', async () => {
  const staticPublicDns: DnsResolver = async () => [{ address: '93.184.216.34', family: 4 }]

  const blockedUrls = [
    'file:///etc/passwd',
    'ftp://cdn.example.com/track.mp3',
    'gopher://127.0.0.1:70/',
    'javascript:alert(1)',
    'http://user:pass@93.184.216.34/track.mp3',
    'http://localhost/track.mp3',
    'http://localhost./track.mp3',
    'http://sub.localhost/track.mp3',
    'http://printer.local/track.mp3',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://127.0.0.1:9500/api/ipc/hello',
    'http://2130706433/track.mp3',
    'http://0x7f000001/track.mp3',
    'http://127.1/track.mp3',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:9500/track.mp3',
    'http://[::ffff:127.0.0.1]/track.mp3',
    'http://[::ffff:7f00:1]/track.mp3',
    'http://[fe80::1]/track.mp3',
    'http://[fd00::1]/track.mp3',
  ]

  for (const url of blockedUrls) {
    await assert.rejects(
      assertSafeProxyUrl(url, { dnsResolver: staticPublicDns }),
      SsrfBlockedError,
      `expected ${url} to throw SsrfBlockedError`
    )
  }

  // Dual-record DNS: public A + loopback AAAA must be blocked
  const dualRecordResolver: DnsResolver = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '::1', family: 6 },
  ]
  await assert.rejects(
    assertSafeProxyUrl('https://dual.example.com/audio.mp3', { dnsResolver: dualRecordResolver }),
    (err: unknown) => err instanceof SsrfBlockedError && err.code === 'SSRF_BLOCKED_RESOLVED_IP'
  )

  // Empty DNS response or DNS failure must fail closed
  await assert.rejects(
    assertSafeProxyUrl('https://empty.example.com/audio.mp3', { dnsResolver: async () => [] }),
    SsrfBlockedError
  )
  await assert.rejects(
    assertSafeProxyUrl('https://nxdomain.example.com/audio.mp3', {
      dnsResolver: async () => {
        throw new Error('ENOTFOUND')
      },
    }),
    SsrfBlockedError
  )

  // Valid public domain passes and returns validated addresses
  const valid = await assertSafeProxyUrl('https://cdn.example.com/track.mp3', { dnsResolver: staticPublicDns })
  assert.equal(valid.hostname, 'cdn.example.com')
  assert.deepEqual(valid.addresses, [{ address: '93.184.216.34', family: 4 }])

  // Transparent proxy Fake-IP (198.18.0.0/15): allowed when returned by host DNS for a public domain,
  // but still blocked as a direct IP literal to prevent probing local Fake-IP space directly.
  const fakeIpDns: DnsResolver = async () => [{ address: '198.18.7.51', family: 4 }]
  const viaFakeIp = await assertSafeProxyUrl('http://imge.kugou.com/cover.png', { dnsResolver: fakeIpDns })
  assert.equal(viaFakeIp.hostname, 'imge.kugou.com')
  assert.deepEqual(viaFakeIp.addresses, [{ address: '198.18.7.51', family: 4 }])
  await assert.rejects(
    assertSafeProxyUrl('http://198.18.7.51/cover.png', { dnsResolver: staticPublicDns }),
    (err: unknown) => err instanceof SsrfBlockedError && err.code === 'SSRF_BLOCKED_IP'
  )
})

test('fetchSafeProxyStream re-validates every redirect hop and blocks 302-to-localhost/metadata/rebind', async (t) => {
  const upstreamServer = http.createServer((req, res) => {
    const reqUrl = req.url ?? '/'
    if (reqUrl === '/redir-localhost.mp3') {
      res.writeHead(302, { Location: 'http://127.0.0.1:9500/secret.mp3' })
      res.end()
      return
    }
    if (reqUrl === '/redir-metadata.mp3') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
      res.end()
      return
    }
    if (reqUrl === '/redir-mapped-v6.mp3') {
      res.writeHead(302, { Location: 'http://[::ffff:127.0.0.1]/secret.mp3' })
      res.end()
      return
    }
    if (reqUrl === '/redir-rebind.mp3') {
      res.writeHead(302, { Location: 'http://rebind.example.com/final.mp3' })
      res.end()
      return
    }
    if (reqUrl === '/redir-loop.mp3') {
      res.writeHead(302, { Location: 'http://cdn.example.com/redir-loop.mp3' })
      res.end()
      return
    }
    if (reqUrl === '/redir-public.mp3') {
      res.writeHead(302, { Location: 'http://cdn2.example.com/audio-final.mp3' })
      res.end()
      return
    }
    if (reqUrl === '/audio-final.mp3') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      res.end('AUDIO_OK_BYTES')
      return
    }
    res.writeHead(404)
    res.end('Not Found')
  })

  upstreamServer.listen(0, '127.0.0.1')
  await once(upstreamServer, 'listening')
  t.after(() => new Promise<void>((resolve) => upstreamServer.close(() => resolve())))
  const { port } = upstreamServer.address() as AddressInfo

  const dnsResolver: DnsResolver = async (hostname) => {
    if (hostname === 'rebind.example.com') {
      return [{ address: '127.0.0.1', family: 4 }]
    }
    return [{ address: '93.184.216.34', family: 4 }]
  }

  for (const pathName of ['/redir-localhost.mp3', '/redir-metadata.mp3', '/redir-mapped-v6.mp3', '/redir-rebind.mp3']) {
    const { transport, calls } = createLocalRedirectTransport(port)
    await assert.rejects(
      fetchSafeProxyStream(`http://cdn.example.com${pathName}`, { dnsResolver, transport }),
      SsrfBlockedError,
      `expected redirect ${pathName} to be blocked`
    )
    assert.equal(calls.length, 1, `redirect target must NEVER be contacted for ${pathName}`)
  }

  // Redirect loop exceeds maxRedirects
  const loopHarness = createLocalRedirectTransport(port)
  await assert.rejects(
    fetchSafeProxyStream('http://cdn.example.com/redir-loop.mp3', {
      dnsResolver,
      transport: loopHarness.transport,
      maxRedirects: 2,
    }),
    (err: unknown) => err instanceof SsrfBlockedError && err.code === 'SSRF_TOO_MANY_REDIRECTS'
  )
  assert.equal(loopHarness.calls.length, 3)

  // Public -> public redirect succeeds cleanly
  const okHarness = createLocalRedirectTransport(port)
  const result = await fetchSafeProxyStream('http://cdn.example.com/redir-public.mp3', {
    dnsResolver,
    transport: okHarness.transport,
  })
  assert.equal(result.statusCode, 200)
  assert.equal(result.finalUrl, 'http://cdn2.example.com/audio-final.mp3')
  assert.deepEqual(result.redirectChain, [
    'http://cdn.example.com/redir-public.mp3',
    'http://cdn2.example.com/audio-final.mp3',
  ])
  assert.equal(await readStreamText(result.body), 'AUDIO_OK_BYTES')
})

test('audio proxy enforces concurrency cap (503 + Retry-After) and releases slots on client abort, SSRF block, and completion', async (t) => {
  const limiter = new ProxyConcurrencyLimiter({ maxConcurrent: 2, retryAfterSeconds: 4 })
  const activeStreams: PassThrough[] = []
  let transportCalls = 0

  const transport: SafeProxyTransport = async () => {
    transportCalls += 1
    const stream = new PassThrough()
    activeStreams.push(stream)
    // Emit initial chunk so response headers flush immediately while keeping stream open
    stream.write('ID3-AUDIO-CHUNK-1')
    return {
      statusCode: 200,
      headers: {
        'content-type': 'audio/mpeg',
      },
      body: stream,
      destroy: () => stream.destroy(),
    }
  }

  const dnsResolver: DnsResolver = async () => [{ address: '93.184.216.34', family: 4 }]

  const app = new Koa()
  app.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err
  })
  const router = new Router({ prefix: '/api' })
  router.get(`${PROXY_URL_PATH}/:url`, async (ctx) => {
    await handleSafeProxyUrlRequest(ctx, ctx.params.url, {
      limiter,
      dnsResolver,
      transport,
    })
  })
  app.use(router.routes())
  app.use(router.allowedMethods())

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const publicTrack = encodeURIComponent('https://cdn.example.com/song.mp3')

  // SSRF target returns 403 and releases slot immediately
  const ssrfRes = await fetch(`${origin}/api/p_url/${encodeURIComponent('http://127.0.0.1:9500/song.mp3')}`)
  assert.equal(ssrfRes.status, 403)
  assert.equal(limiter.activeCount, 0)
  assert.equal(transportCalls, 0)

  // Disallowed extension returns 404 before upstream transport and releases slot
  const badExtRes = await fetch(`${origin}/api/p_url/${encodeURIComponent('https://cdn.example.com/index.html')}`)
  assert.equal(badExtRes.status, 404)
  assert.equal(limiter.activeCount, 0)
  assert.equal(transportCalls, 0)

  // Hold 2 concurrent open audio streams
  const abort1 = new AbortController()
  const res1 = await fetch(`${origin}/api/p_url/${publicTrack}`, { signal: abort1.signal })
  assert.equal(res1.status, 200)

  const res2 = await fetch(`${origin}/api/p_url/${publicTrack}`)
  assert.equal(res2.status, 200)
  assert.equal(limiter.activeCount, 2)

  // 3rd concurrent stream is rejected with 503 + Retry-After
  const saturatedRes = await fetch(`${origin}/api/p_url/${publicTrack}`)
  assert.equal(saturatedRes.status, 503)
  assert.equal(saturatedRes.headers.get('retry-after'), '4')
  assert.equal(limiter.activeCount, 2)

  // Abort stream 1 mid-flight -> slot must be released and upstream stream destroyed
  abort1.abort()
  await new Promise<void>((resolve) => {
    const deadline = Date.now() + 2000
    const poll = () => {
      if (limiter.activeCount === 1 || Date.now() > deadline) {
        resolve()
        return
      }
      setTimeout(poll, 15)
    }
    poll()
  })
  assert.equal(limiter.activeCount, 1)
  assert.equal(activeStreams[0].destroyed, true)

  // A new stream can now acquire the freed slot
  const res3 = await fetch(`${origin}/api/p_url/${publicTrack}`)
  assert.equal(res3.status, 200)
  assert.equal(limiter.activeCount, 2)

  // End streams 2 and 3 normally and consume bodies -> activeCount returns to 0
  activeStreams[1].end('END-2')
  activeStreams[2].end('END-3')
  assert.equal(await res2.text(), 'ID3-AUDIO-CHUNK-1END-2')
  assert.equal(await res3.text(), 'ID3-AUDIO-CHUNK-1END-3')

  await new Promise<void>((resolve) => {
    const deadline = Date.now() + 2000
    const poll = () => {
      if (limiter.activeCount === 0 || Date.now() > deadline) {
        resolve()
        return
      }
      setTimeout(poll, 15)
    }
    poll()
  })
  assert.equal(limiter.activeCount, 0)
})

test('SlidingWindowRateLimiter enforces sliding window precision and hard bounded memory cap', () => {
  let clock = 1_000_000
  const limiter = new SlidingWindowRateLimiter({
    maxEntries: 50,
    cleanupIntervalMs: 0,
    now: () => clock,
  })

  try {
    // 3 requests spread across a 1000ms window
    assert.equal(limiter.check('api:1.2.3.4', 3, 1000).allowed, true)
    clock += 400
    assert.equal(limiter.check('api:1.2.3.4', 3, 1000).allowed, true)
    clock += 400
    assert.equal(limiter.check('api:1.2.3.4', 3, 1000).allowed, true)

    // At t=+800ms, 4th request is denied with Retry-After >= 1s
    const denied = limiter.check('api:1.2.3.4', 3, 1000)
    assert.equal(denied.allowed, false)
    assert.equal(denied.remaining, 0)
    assert.ok(denied.retryAfterSeconds >= 1)

    // At t=+1001ms, only the first request expired -> exactly 1 slot opens
    clock += 201
    const reopened = limiter.check('api:1.2.3.4', 3, 1000)
    assert.equal(reopened.allowed, true)
    assert.equal(reopened.remaining, 0)
    assert.equal(limiter.check('api:1.2.3.4', 3, 1000).allowed, false)

    // Memory cap stress: flood 500 distinct IPs -> map size NEVER exceeds maxEntries (50)
    for (let i = 0; i < 500; i++) {
      limiter.check(`api:198.51.100.${i}`, 10, 60_000)
      assert.ok(limiter.size <= 50, `store size ${limiter.size} exceeded maxEntries 50`)
    }
    assert.equal(limiter.size, 50)

    // Advancing clock beyond windowMs allows evictExpired() to reclaim all entries
    clock += 61_000
    const evicted = limiter.evictExpired()
    assert.equal(evicted, 50)
    assert.equal(limiter.size, 0)
  } finally {
    limiter.dispose()
  }
})

test('registerSecurityMiddleware sets CSP/security headers, enforces per-route 429 + Retry-After, and exempts /healthz', async (t) => {
  const app = new Koa()
  // Simulate createServerApp() order: reqInitMiddleware + logHttpMiddleware + route handlers BEFORE registerSecurityMiddleware()
  const reqInitMiddleware: Koa.Middleware = async (ctx, next) => {
    ;(ctx as Koda.RequestContext).userIp = ctx.get('x-test-ip') || '10.1.1.1'
    ;(ctx as Koda.RequestContext).now = Date.now()
    return next()
  }
  const logHttpMiddleware: Koa.Middleware = async (_ctx, next) => next()
  app.use(reqInitMiddleware)
  app.use(logHttpMiddleware)

  const router = new Router()
  router.get('/', (ctx) => {
    ctx.type = 'text/html'
    ctx.body = '<!doctype html><html><body>ok</body></html>'
  })
  router.get('/healthz', (ctx) => {
    ctx.body = { status: 'ok' }
  })
  router.get('/api/search', (ctx) => {
    ctx.body = { items: [] }
  })
  router.get('/api/ipc/hello', (ctx) => {
    ctx.body = IPC_CODE.helloMsg
  })
  app.use(router.routes())

  const security = registerSecurityMiddleware(app, {
    rateLimit: {
      cleanupIntervalMs: 0,
      maxEntries: 100,
      rules: {
        search: { limit: 2, windowMs: 10_000 },
        api: { limit: 3, windowMs: 10_000 },
        default: { limit: 10, windowMs: 10_000 },
      },
    },
  })
  t.after(() => security.dispose())

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  // 1. Verify security headers & CSP on root HTML
  const homeRes = await fetch(`${origin}/`, { headers: { 'x-test-ip': '203.0.113.10' } })
  assert.equal(homeRes.status, 200)
  assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(homeRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
  assert.equal(homeRes.headers.get('x-frame-options'), 'SAMEORIGIN')
  const permissionsPolicy = homeRes.headers.get('permissions-policy') ?? ''
  assert.match(permissionsPolicy, /camera=\(\)/)
  assert.match(permissionsPolicy, /microphone=\(\)/)
  assert.match(permissionsPolicy, /geolocation=\(\)/)

  const csp = homeRes.headers.get('content-security-policy') ?? ''
  assert.match(csp, /default-src 'self'/)
  assert.match(csp, /object-src 'none'/)
  assert.match(csp, /frame-ancestors 'self'/)
  assert.match(csp, /script-src[^;]*'self'/)
  assert.match(csp, /script-src[^;]*'unsafe-inline'/)
  assert.match(csp, /script-src[^;]*'wasm-unsafe-eval'/)
  assert.match(csp, /style-src[^;]*'unsafe-inline'/)
  assert.match(csp, /img-src[^;]*https:/)
  assert.match(csp, /img-src[^;]*data:/)
  assert.match(csp, /img-src[^;]*blob:/)
  assert.match(csp, /media-src[^;]*blob:/)
  assert.match(csp, /worker-src[^;]*'self'/)
  assert.match(csp, /worker-src[^;]*blob:/)
  assert.match(csp, /connect-src[^;]*ws:/)
  assert.match(csp, /connect-src[^;]*wss:/)

  // 2. Sliding-window 429 on /api/search with X-RateLimit-* and Retry-After
  const ipHeaders = { 'x-test-ip': '203.0.113.20' }
  const s1 = await fetch(`${origin}/api/search`, { headers: ipHeaders })
  assert.equal(s1.status, 200)
  assert.equal(s1.headers.get('x-ratelimit-limit'), '2')
  assert.equal(s1.headers.get('x-ratelimit-remaining'), '1')
  assert.ok(Number(s1.headers.get('x-ratelimit-reset')) > 0)

  const s2 = await fetch(`${origin}/api/search`, { headers: ipHeaders })
  assert.equal(s2.status, 200)
  assert.equal(s2.headers.get('x-ratelimit-remaining'), '0')

  const s3 = await fetch(`${origin}/api/search`, { headers: ipHeaders })
  assert.equal(s3.status, 429)
  assert.equal(s3.headers.get('x-ratelimit-remaining'), '0')
  assert.ok(Number(s3.headers.get('retry-after')) >= 1)
  assert.equal(s3.headers.get('x-content-type-options'), 'nosniff')

  // Exhausting search bucket does not block separate API bucket or another IP
  const apiOk = await fetch(`${origin}/api/ipc/hello`, { headers: ipHeaders })
  assert.equal(apiOk.status, 200)
  const otherIpOk = await fetch(`${origin}/api/search`, { headers: { 'x-test-ip': '203.0.113.21' } })
  assert.equal(otherIpOk.status, 200)

  // 3. /healthz is strictly exempt from rate limiting while still receiving security headers
  for (let i = 0; i < 20; i++) {
    const hz = await fetch(`${origin}/healthz`, { headers: ipHeaders })
    assert.equal(hz.status, 200)
    assert.equal(hz.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(hz.headers.get('x-ratelimit-limit'), null)
  }
})

test('deploy-web-release.sh syntax check and smoke probe helpers verify /healthz, security headers, API, and proxy SSRF', async (t) => {
  const syntaxCheck = spawnSync('bash', ['-n', deployScriptPath], { encoding: 'utf8' })
  assert.equal(syntaxCheck.status, 0, syntaxCheck.stderr)

  let healthStatus: 'ok' | 'degraded' = 'ok'
  const app = new Koa()
  const router = new Router()
  router.get('/', (ctx) => {
    ctx.type = 'text/html'
    ctx.body = '<html>ok</html>'
  })
  router.get('/healthz', (ctx) => {
    ctx.status = healthStatus === 'ok' ? 200 : 503
    ctx.body = { status: healthStatus }
  })
  router.get('/api/ipc/hello', (ctx) => {
    ctx.body = IPC_CODE.helloMsg
  })
  router.get('/api/ipc/id', (ctx) => {
    ctx.body = `${IPC_CODE.idPrefix}test-server`
  })
  router.get('/api/p_static/:name', (ctx) => {
    ctx.status = 404
    ctx.body = 'Not Found'
  })
  router.get('/api/p_url/:url', (ctx) => {
    ctx.status = 403
    ctx.body = 'Forbidden'
  })
  app.use(router.routes())

  const security = registerSecurityMiddleware(app, { rateLimit: { cleanupIntervalMs: 0 } })
  t.after(() => security.dispose())

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const runBashProbe = async (snippet: string): Promise<{ status: number | null; stderr: string }> => {
    const child = spawn('bash', ['-ec', snippet, '_', deployScriptPath, origin], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    const [status] = (await once(child, 'close')) as [number | null]
    return { status, stderr }
  }

  const healthyProbe = await runBashProbe('source "$1"; probe_healthz "$2" && probe_api_and_audio_smoke "$2" 1')
  assert.equal(healthyProbe.status, 0, healthyProbe.stderr)

  healthStatus = 'degraded'
  const degradedProbe = await runBashProbe('source "$1"; probe_healthz "$2"')
  assert.notEqual(degradedProbe.status, 0, 'probe_healthz must fail when /healthz is degraded')
})

test('image proxy injects CDN Referer, retries transient 502/network failures, and sets Cache-Control', async (t) => {
  const limiter = new ProxyConcurrencyLimiter({ maxConcurrent: 8, retryAfterSeconds: 2 })
  const seenHeaders: Array<Record<string, string | string[]>> = []
  let attempts = 0

  const transport: SafeProxyTransport = async (_target, headers) => {
    attempts += 1
    seenHeaders.push({ ...headers })
    if (attempts === 1) {
      throw new Error('ECONNRESET')
    }
    if (attempts === 2) {
      const errStream = new PassThrough()
      errStream.end('Bad Gateway')
      return {
        statusCode: 502,
        headers: { 'content-type': 'text/plain' },
        body: errStream,
        destroy: () => errStream.destroy(),
      }
    }
    const okStream = new PassThrough()
    okStream.end('FAKE-JPEG-BYTES')
    return {
      statusCode: 200,
      headers: { 'content-type': 'image/jpeg' },
      body: okStream,
      destroy: () => okStream.destroy(),
    }
  }

  const dnsResolver: DnsResolver = async () => [{ address: '93.184.216.34', family: 4 }]
  const app = new Koa()
  const router = new Router({ prefix: '/api' })
  router.get(`${PROXY_URL_PATH}/:url`, async (ctx) => {
    await handleSafeProxyUrlRequest(ctx, ctx.params.url, {
      limiter,
      dnsResolver,
      transport,
      imageRetryDelaysMs: [5, 10],
    })
  })
  app.use(router.routes())

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const neteasePic = encodeURIComponent('https://p1.music.126.net/abc/cover.jpg')
  const res = await fetch(`${origin}/api/p_url/${neteasePic}`)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'FAKE-JPEG-BYTES')
  assert.equal(attempts, 3)
  assert.equal(seenHeaders[0].referer, 'https://music.163.com/')
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400')
  assert.equal(limiter.activeCount, 0)
})

test('image proxy allows .avif, .bmp, and Bilibili @resize suffixes while rejecting disallowed extensions', async (t) => {
  const allowedUrls = [
    'https://cdn.example.com/cover.avif',
    'https://cdn.example.com/cover.bmp',
    'https://i0.hdslb.com/bfs/archive/abc123.jpg@500w_500h',
    'https://i0.hdslb.com/bfs/archive/abc123.jpg@500w_500h.webp',
    'https://i0.hdslb.com/bfs/archive/abc123.png@500w_500h_1c.avif',
  ]
  for (const url of allowedUrls) {
    assert.equal(isAllowedProxyExtension(url), true, `expected ${url} to be allowed`)
  }

  const disallowedUrls = [
    'https://cdn.example.com/index.html',
    'https://cdn.example.com/vector.svg',
    'https://cdn.example.com/index.html@500w_500h',
    'https://cdn.example.com/index.html@500w.webp',
    'https://i0.hdslb.com/bfs/archive/abc.jpg@evil.html',
    'https://i0.hdslb.com/bfs/archive/abc.jpg@500w.svg',
    'https://i0.hdslb.com/bfs/archive/abc.jpg@',
  ]
  for (const url of disallowedUrls) {
    assert.equal(isAllowedProxyExtension(url), false, `expected ${url} to be rejected`)
  }

  const limiter = new ProxyConcurrencyLimiter({ maxConcurrent: 4, retryAfterSeconds: 2 })
  const seenHeaders: Array<Record<string, string | string[]>> = []
  const transport: SafeProxyTransport = async (_target, headers) => {
    seenHeaders.push({ ...headers })
    const okStream = new PassThrough()
    okStream.end('BILIBILI-IMG')
    return {
      statusCode: 200,
      headers: { 'content-type': 'image/avif' },
      body: okStream,
      destroy: () => okStream.destroy(),
    }
  }
  const dnsResolver: DnsResolver = async () => [{ address: '93.184.216.34', family: 4 }]

  const app = new Koa()
  const router = new Router({ prefix: '/api' })
  router.get(`${PROXY_URL_PATH}/:url`, async (ctx) => {
    await handleSafeProxyUrlRequest(ctx, ctx.params.url, { limiter, dnsResolver, transport })
  })
  app.use(router.routes())

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const biliUrl = encodeURIComponent('https://i0.hdslb.com/bfs/archive/abc123.jpg@500w_500h')
  const okRes = await fetch(`${origin}/api/p_url/${biliUrl}`)
  assert.equal(okRes.status, 200)
  assert.equal(await okRes.text(), 'BILIBILI-IMG')
  assert.equal(seenHeaders[0].referer, 'https://www.bilibili.com/')
  assert.equal(okRes.headers.get('cache-control'), 'public, max-age=86400')

  const badRes = await fetch(`${origin}/api/p_url/${encodeURIComponent('https://i0.hdslb.com/bfs/archive/evil.html@500w.webp')}`)
  assert.equal(badRes.status, 404)
  assert.equal(limiter.activeCount, 0)
})

test('createCorsOriginHandler never reflects arbitrary Origin when whitelist is empty', () => {
  const emptyHandler = createCorsOriginHandler([])
  const fakeCtx = { header: { origin: 'https://evil.example' } } as unknown as Koa.Context
  assert.equal(emptyHandler(fakeCtx), '')

  const allowHandler = createCorsOriginHandler(['https://trusted.local'])
  assert.equal(allowHandler(fakeCtx), '')
  assert.equal(allowHandler({ header: { origin: 'https://trusted.local' } } as unknown as Koa.Context), 'https://trusted.local')
})

test('web-server capability-sliced RPC never exposes desktop extension management, window, or fileSystemAction handlers', () => {
  const harness = createMockHostAdapter()
  const stubServices = {
    music: {},
    player: {},
    musicList: {},
    resources: {},
    command: {},
    hotKeyData: {},
    extension: {},
  } as never
  const webExpose = {
    ...createSharedMainHandlers(harness.adapter, stubServices),
    ...createExposeApp({
      setSystemMode: () => {},
      getClientInfos: () => [],
      removeSession: () => {},
    }),
  } as Record<string, unknown>

  const forbiddenOnWeb = [
    'downloadAndParseExtension',
    'installExtension',
    'updateExtension',
    'uninstallExtension',
    'enableExtension',
    'disableExtension',
    'startExtension',
    'restartExtension',
    'restartExtensionHost',
    'updateExtensionSettings',
    'fileSystemAction',
    'minWindow',
    'exitApp',
    'showOpenDialog',
    'showSaveDialog',
    'openDevTools',
    'getSystemFonts',
  ]
  for (const method of forbiddenOnWeb) {
    assert.equal(method in webExpose, false, `Web RPC surface must not expose ${method}`)
  }
  assert.equal(typeof webExpose.getLoginDevices, 'function')
  assert.equal(typeof webExpose.setSystemThemeMode, 'function')
  assert.equal(typeof webExpose.getExtensionList, 'function')
})

test('observability /metrics and /api/diagnostics/slo allow LAN/Tailscale/loopback IPs and block public IPs', async (t) => {
  assert.equal(isPrivateOrLocalClientIp('127.0.0.1'), true)
  assert.equal(isPrivateOrLocalClientIp('::ffff:127.0.0.1'), true)
  assert.equal(isPrivateOrLocalClientIp('::1'), true)
  assert.equal(isPrivateOrLocalClientIp('192.168.1.25'), true)
  assert.equal(isPrivateOrLocalClientIp('10.0.0.8'), true)
  assert.equal(isPrivateOrLocalClientIp('172.16.4.2'), true)
  assert.equal(isPrivateOrLocalClientIp('100.100.100.100'), true)
  assert.equal(isPrivateOrLocalClientIp('fd7a:115c:a1e0::1'), true)
  assert.equal(isPrivateOrLocalClientIp('203.0.113.10'), false)
  assert.equal(isPrivateOrLocalClientIp('8.8.8.8'), false)
  assert.equal(isPrivateOrLocalClientIp('2001:4860:4860::8888'), false)

  let simulatedIp = '203.0.113.10'
  const app = new Koa()
  app.use(async (ctx, next) => {
    ;(ctx as { userIp?: string }).userIp = simulatedIp
    await next()
  })
  const detach = registerObservabilityRoutes(app, {
    attachDiagnosticsBridge: false,
    runHealthCheck: async () => ({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptimeSec: 1,
      checks: {
        sqlite: { status: 'ok', latencyMs: 1 },
        workers: { status: 'ok', latencyMs: 0 },
        audioCache: { status: 'ok', latencyMs: 0 },
      },
    }),
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    detach()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  assert.equal((await fetch(`${origin}/healthz`)).status, 200)
  assert.equal((await fetch(`${origin}/metrics`)).status, 403)
  assert.equal((await fetch(`${origin}/api/diagnostics/slo`)).status, 403)

  simulatedIp = '100.64.12.34'
  assert.equal((await fetch(`${origin}/metrics`)).status, 200)
  assert.equal((await fetch(`${origin}/api/diagnostics/slo`)).status, 200)
})

test('checkAllowPathReal rejects symlinks escaping allowed directories', async (t) => {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'koda-fs-symlink-'))
  t.after(() => fs.rm(baseDir, { recursive: true, force: true }))

  const allowedDir = path.join(baseDir, 'allowed')
  const outsideDir = path.join(baseDir, 'outside')
  await fs.mkdir(allowedDir, { recursive: true })
  await fs.mkdir(outsideDir, { recursive: true })
  await fs.writeFile(path.join(allowedDir, 'safe.txt'), 'ok', 'utf8')
  await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'nope', 'utf8')
  await fs.symlink(outsideDir, path.join(allowedDir, 'escape-link'))

  assert.equal(await checkAllowPathReal(path.join(allowedDir, 'safe.txt'), [allowedDir]), true)
  assert.equal(await checkAllowPathReal(path.join(allowedDir, 'escape-link', 'secret.txt'), [allowedDir]), false)
})

test('writeJsonAtomic and writeJsonAtomicSync persist JSON cleanly without leaving tmp files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'koda-atomic-json-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))

  const filePath = path.join(dir, 'state.json')
  await Promise.all([
    writeJsonAtomic(filePath, { v: 1 }),
    writeJsonAtomic(filePath, { v: 2 }),
  ])
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), { v: 2 })

  writeJsonAtomicSync(filePath, { v: 3 })
  assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), { v: 3 })
  assert.deepEqual(await fs.readdir(dir), ['state.json'])
})
