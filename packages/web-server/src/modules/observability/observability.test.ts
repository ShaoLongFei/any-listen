import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { sourceDiagnostics } from '@any-listen/app/modules/resources/sourceDiagnostics'
import Router from '@koa/router'
import Koa from 'koa'

import { runHealthChecks, type HealthCheckDeps } from './healthCheck.ts'
import { computePercentile, PlaybackSloTracker } from './playbackSloTracker.ts'
import {
  collectRuntimeMetrics,
  formatMetricsJson,
  formatPrometheusMetrics,
  PROMETHEUS_CONTENT_TYPE,
} from './prometheusFormatter.ts'
import { registerObservabilityRoutes } from './routes.ts'

const startTestServer = async (app: Koa): Promise<{ origin: string; close: () => Promise<void> }> => {
  const server = http.createServer(app.callback())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}

test('computePercentile and TTFA P50/P95/P99 math handle empty, single, and full distributions', () => {
  assert.equal(computePercentile([], 0.5), null)
  assert.equal(computePercentile([42], 0.5), 42)
  assert.equal(computePercentile([42], 0.99), 42)

  const tracker = new PlaybackSloTracker({ maxTtfaSamples: 256 })
  const empty = tracker.snapshot()
  assert.equal(empty.ttfa.samples, 0)
  assert.equal(empty.ttfa.p50Ms, null)
  assert.equal(empty.ttfa.p95Ms, null)
  assert.equal(empty.ttfa.p99Ms, null)

  // Insert 1..100 in reverse order to ensure sorting is exact.
  for (let ms = 100; ms >= 1; ms--) {
    tracker.recordTtfa(ms)
  }
  // Invalid values must be ignored.
  tracker.recordTtfa(Number.NaN)
  tracker.recordTtfa(Number.POSITIVE_INFINITY)

  const snap = tracker.snapshot()
  assert.equal(snap.ttfa.samples, 100)
  assert.equal(snap.ttfa.totalSamples, 100)
  assert.equal(snap.ttfa.p50Ms, 50)
  assert.equal(snap.ttfa.p95Ms, 95)
  assert.equal(snap.ttfa.p99Ms, 99)
  assert.equal(snap.ttfa.minMs, 1)
  assert.equal(snap.ttfa.maxMs, 100)
  assert.equal(snap.ttfa.avgMs, 50.5)

  const bucket50 = snap.ttfa.buckets.find((b) => b.le === 50)
  const bucket100 = snap.ttfa.buckets.find((b) => b.le === 100)
  assert.equal(bucket50?.count, 50)
  assert.equal(bucket100?.count, 100)
})

test('PlaybackSloTracker enforces bounded memory under high volume', () => {
  const tracker = new PlaybackSloTracker({
    maxTtfaSamples: 128,
    maxSources: 16,
    maxReconnectSamples: 64,
    maxTrackedClients: 32,
  })

  // 20,000 TTFA samples: first 19,872 are 5000ms, last 128 are 120ms.
  for (let i = 0; i < 19_872; i++) {
    tracker.recordTtfa(5000)
  }
  for (let i = 0; i < 128; i++) {
    tracker.recordTtfa(120)
  }

  // 200 distinct sources (exceeding maxSources = 16).
  for (let i = 0; i < 200; i++) {
    tracker.recordSourceAttempt(`source-${i}`)
    tracker.recordSourceHit(`source-${i}`)
  }

  // 500 distinct WS clients + reconnects (exceeding maxTrackedClients = 32, maxReconnectSamples = 64).
  const baseTime = 1_700_000_000_000
  for (let i = 0; i < 500; i++) {
    const id = `client-${i}`
    tracker.recordWsConnect(id, baseTime + i)
    tracker.recordWsConnect(id, baseTime + i + 1)
    tracker.recordWsDisconnect(id)
  }

  const sizes = tracker.getBufferSize()
  assert.equal(sizes.ttfa, 128)
  assert.ok(sizes.sources <= 17, `expected bounded sources <= 17, got ${sizes.sources}`)
  assert.equal(sizes.reconnectTimestamps, 64)
  assert.equal(sizes.trackedClients, 32)

  const snap = tracker.snapshot(baseTime + 1000)
  assert.equal(snap.ttfa.samples, 128)
  assert.equal(snap.ttfa.totalSamples, 20_000)
  // Ring buffer now holds only the latest 128 samples (all 120ms).
  assert.equal(snap.ttfa.p50Ms, 120)
  assert.equal(snap.ttfa.p95Ms, 120)
  assert.equal(snap.ttfa.p99Ms, 120)

  const overflow = snap.sources.find((s) => s.sourceId === '__other__')
  assert.ok(overflow, 'overflow sources should be folded into __other__')
  assert.equal(overflow.attempts, 200 - 16)
})

test('PlaybackSloTracker computes first-play, cache, per-source, and WebSocket rates accurately', () => {
  const tracker = new PlaybackSloTracker({ reconnectWindowMs: 60_000 })

  tracker.recordFirstPlay(true, 180)
  tracker.recordFirstPlay(true, 260)
  tracker.recordFirstPlay(true, 420)
  tracker.recordFirstPlay(false)

  tracker.recordCacheAccess(true)
  tracker.recordCacheAccess(true)
  tracker.recordCacheAccess(true)
  tracker.recordCacheAccess(false)

  // Source A: 10 attempts -> 7 hits, 2 errors, 1 preview interception
  for (let i = 0; i < 10; i++) tracker.recordSourceAttempt('wy-primary')
  for (let i = 0; i < 7; i++) tracker.recordSourceHit('wy-primary')
  for (let i = 0; i < 2; i++) tracker.recordSourceError('wy-primary')
  tracker.recordPreviewInterception('wy-primary')

  const t0 = 1_700_000_000_000
  assert.equal(tracker.recordWsConnect('dev-1', t0), false)
  tracker.recordWsDisconnect('dev-1')
  assert.equal(tracker.recordWsConnect('dev-1', t0 + 5_000), true)
  assert.equal(tracker.recordWsConnect('dev-2', t0 + 10_000), false)

  const snap = tracker.snapshot(t0 + 20_000)
  assert.equal(snap.firstPlay.attempts, 4)
  assert.equal(snap.firstPlay.succeeded, 3)
  assert.equal(snap.firstPlay.failed, 1)
  assert.equal(snap.firstPlay.successRate, 0.75)

  assert.equal(snap.cache.hits, 3)
  assert.equal(snap.cache.misses, 1)
  assert.equal(snap.cache.total, 4)
  assert.equal(snap.cache.hitRate, 0.75)

  const src = snap.sources.find((s) => s.sourceId === 'wy-primary')
  assert.ok(src)
  assert.equal(src.attempts, 10)
  assert.equal(src.hits, 7)
  assert.equal(src.errors, 2)
  assert.equal(src.previewInterceptions, 1)
  assert.equal(src.hitRate, 0.7)
  assert.equal(src.errorRate, 0.2)
  assert.equal(src.previewInterceptionRate, 0.1)

  assert.equal(snap.websocket.activeConnections, 2)
  assert.equal(snap.websocket.totalConnections, 3)
  assert.equal(snap.websocket.reconnects, 1)
  assert.equal(snap.websocket.disconnects, 1)
  assert.equal(snap.websocket.reconnectsPerMinute, 1)

  // After window elapses, reconnectsPerMinute drops to 0 while total reconnects stays 1.
  const later = tracker.snapshot(t0 + 120_000)
  assert.equal(later.websocket.reconnects, 1)
  assert.equal(later.websocket.reconnectsPerMinute, 0)
})

test('Prometheus formatter outputs valid text/plain; version=0.0.4 exposition format', () => {
  const tracker = new PlaybackSloTracker()
  tracker.recordFirstPlay(true, 145)
  tracker.recordFirstPlay(true, 620)
  tracker.recordFirstPlay(false)
  tracker.recordCacheAccess(true)
  tracker.recordCacheAccess(false)
  tracker.recordSourceAttempt('ext"quote\\line\n1')
  tracker.recordSourceHit('ext"quote\\line\n1')
  tracker.recordPreviewInterception('ext-preview')
  tracker.recordWsConnect('c1', 1000)
  tracker.recordWsConnect('c1', 2000)

  const slo = tracker.snapshot(3000)
  const runtime = collectRuntimeMetrics(() => 123)
  const text = formatPrometheusMetrics(slo, runtime)

  assert.ok(text.endsWith('\n'), 'Prometheus exposition must end with trailing newline')
  assert.ok(!text.includes('NaN') && !text.includes('undefined'), 'Must not contain NaN or undefined')

  const lines = text.trimEnd().split('\n')
  const metricLineRe =
    /^[a-zA-Z_:][a-zA-Z0-9_:]*(\{[a-zA-Z_][a-zA-Z0-9_]*="(?:[^"\\]|\\["\\n])*"(?:,[a-zA-Z_][a-zA-Z0-9_]*="(?:[^"\\]|\\["\\n])*")*\})? -?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/

  for (const line of lines) {
    if (line.startsWith('# HELP ') || line.startsWith('# TYPE ')) continue
    assert.match(line, metricLineRe, `Invalid Prometheus metric line: ${line}`)
  }

  assert.ok(text.includes('# TYPE anylisten_playback_ttfa_milliseconds histogram'))
  assert.ok(text.includes('anylisten_playback_ttfa_milliseconds_bucket{le="+Inf"} 2'))
  assert.ok(text.includes('anylisten_playback_ttfa_milliseconds_count 2'))
  assert.ok(text.includes('anylisten_playback_ttfa_quantile_milliseconds{quantile="0.5"} 145'))
  assert.ok(text.includes('anylisten_playback_first_play_attempts_total{outcome="success"} 2'))
  assert.ok(text.includes('anylisten_audio_cache_hit_rate 0.5'))
  assert.ok(text.includes('anylisten_ws_reconnects_total 1'))
  assert.ok(text.includes('source="ext\\"quote\\\\line\\n1"'))

  const json = formatMetricsJson(slo, runtime, '2026-12-30T00:00:00.000Z')
  assert.equal(json.runtime.uptimeSec, 123)
  assert.equal(json.slo.firstPlay.succeeded, 2)
})

test('runHealthChecks reports ok when all dependencies pass and degraded when any fails', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-healthz-'))
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  const baseDeps: HealthCheckDeps = {
    checkSqlite: async () => true,
    getCacheDir: () => tempDir,
    getCacheStats: () => ({ entries: 12, totalBytes: 4096, quotaBytes: 1024 * 1024 }),
    checkWorkers: async () => ({
      extensionWorkerReady: true,
      catalogReady: true,
      resourceSourceCount: 5,
      crashMessage: null,
    }),
    getUptimeSec: () => 42,
    now: () => new Date('2026-12-30T12:00:00.000Z'),
  }

  const okResult = await runHealthChecks(baseDeps)
  assert.equal(okResult.status, 'ok')
  assert.equal(okResult.uptimeSec, 42)
  assert.equal(okResult.timestamp, '2026-12-30T12:00:00.000Z')
  assert.equal(okResult.checks.sqlite.status, 'ok')
  assert.equal(okResult.checks.audioCache.status, 'ok')
  assert.equal(okResult.checks.audioCache.details?.entries, 12)
  assert.equal(okResult.checks.workers.status, 'ok')

  const dbDegraded = await runHealthChecks({
    ...baseDeps,
    checkSqlite: async () => {
      throw new Error('SQLITE_CORRUPT')
    },
  })
  assert.equal(dbDegraded.status, 'degraded')
  assert.equal(dbDegraded.checks.sqlite.status, 'degraded')
  assert.match(dbDegraded.checks.sqlite.message ?? '', /SQLITE_CORRUPT/)
  assert.equal(dbDegraded.checks.audioCache.status, 'ok')

  const cacheDegraded = await runHealthChecks({
    ...baseDeps,
    getCacheDir: () => path.join(tempDir, 'does-not-exist'),
  })
  assert.equal(cacheDegraded.status, 'degraded')
  assert.equal(cacheDegraded.checks.audioCache.status, 'degraded')

  const workerDegraded = await runHealthChecks({
    ...baseDeps,
    checkWorkers: async () => ({
      extensionWorkerReady: false,
      catalogReady: false,
      resourceSourceCount: 0,
      crashMessage: 'Worker exited unexpectedly',
    }),
  })
  assert.equal(workerDegraded.status, 'degraded')
  assert.equal(workerDegraded.checks.workers.status, 'degraded')
  assert.match(workerDegraded.checks.workers.message ?? '', /Worker exited/)
})

test('HTTP routes serve /healthz, /metrics (Prometheus + JSON), and /api/diagnostics/slo even with static-file middleware', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-obs-http-'))
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  const tracker = new PlaybackSloTracker()
  let healthy = true

  const app = new Koa()
  // Simulate createServerApp middleware stack: cors -> static-file (non-calling next) -> router dispatch.
  const cors: Koa.Middleware = async (ctx, next) => {
    ctx.set('Access-Control-Allow-Origin', '*')
    await next()
  }
  const staticFileCatchAll: Koa.Middleware = async (ctx, next) => {
    if (!ctx.path.startsWith('/api')) {
      // Mirrors packages/web-server/src/middleware/static-file.ts which does NOT call next() on missing files.
      return
    }
    await next()
  }
  const dispatch: Koa.Middleware = async (_ctx, next) => {
    await next()
  }
  app.use(cors)
  app.use(staticFileCatchAll)
  app.use(dispatch)

  const detach = registerObservabilityRoutes(app, {
    tracker,
    attachDiagnosticsBridge: true,
    health: {
      checkSqlite: async () => healthy,
      getCacheDir: () => tempDir,
      getCacheStats: () => ({ entries: 3, totalBytes: 2048, quotaBytes: 100_000 }),
      checkWorkers: async () => ({
        extensionWorkerReady: healthy,
        catalogReady: healthy,
        resourceSourceCount: 5,
        crashMessage: healthy ? null : 'crashed',
      }),
      getUptimeSec: () => 99,
    },
  })
  t.after(() => {
    detach()
    sourceDiagnostics.reset()
  })

  // Emit real sourceDiagnostics events and verify bridge captures them.
  sourceDiagnostics.record({ traceId: 't1', at: 1, stage: 'request', sourceId: 'kg-1' })
  sourceDiagnostics.record({ traceId: 't1', at: 2, stage: 'winner', sourceId: 'kg-1' })
  sourceDiagnostics.record({ traceId: 't1', at: 3, stage: 'request', sourceId: 'tx-trial' })
  sourceDiagnostics.record({ traceId: 't1', at: 4, stage: 'error', sourceId: 'tx-trial', ok: false, previewIntercepted: true })
  sourceDiagnostics.record({ traceId: 't1', at: 5, stage: 'cache', cache: 'warm', ok: true })
  sourceDiagnostics.record({ traceId: 't1', at: 6, stage: 'playback', ok: true, durationMs: 210 })

  const { origin, close } = await startTestServer(app)
  t.after(close)

  // 1. /healthz ok -> 200
  const healthOk = await fetch(`${origin}/healthz`)
  assert.equal(healthOk.status, 200)
  assert.equal(healthOk.headers.get('access-control-allow-origin'), '*')
  const healthOkJson = (await healthOk.json()) as { status: string; uptimeSec: number; checks: { sqlite: { status: string } } }
  assert.equal(healthOkJson.status, 'ok')
  assert.equal(healthOkJson.uptimeSec, 99)
  assert.equal(healthOkJson.checks.sqlite.status, 'ok')

  // 2. /healthz degraded -> 503 with structured JSON
  healthy = false
  const healthBad = await fetch(`${origin}/healthz`)
  assert.equal(healthBad.status, 503)
  const healthBadJson = (await healthBad.json()) as { status: string; checks: { sqlite: { status: string }; workers: { status: string } } }
  assert.equal(healthBadJson.status, 'degraded')
  assert.equal(healthBadJson.checks.sqlite.status, 'degraded')
  assert.equal(healthBadJson.checks.workers.status, 'degraded')

  // 3. /metrics default -> Prometheus exposition text
  const promRes = await fetch(`${origin}/metrics`)
  assert.equal(promRes.status, 200)
  assert.equal(promRes.headers.get('content-type'), PROMETHEUS_CONTENT_TYPE)
  const promBody = await promRes.text()
  assert.ok(promBody.includes('anylisten_playback_ttfa_quantile_milliseconds{quantile="0.5"} 210'))
  assert.ok(promBody.includes('anylisten_source_requests_total{source="tx-trial",outcome="preview_intercepted"} 1'))

  // 4. /metrics?format=json -> JSON
  const metricsQueryJsonRes = await fetch(`${origin}/metrics?format=json`)
  assert.equal(metricsQueryJsonRes.status, 200)
  assert.match(metricsQueryJsonRes.headers.get('content-type') ?? '', /application\/json/)
  const metricsQueryJson = (await metricsQueryJsonRes.json()) as {
    slo: { firstPlay: { succeeded: number }; cache: { hits: number }; sources: Array<{ sourceId: string; previewInterceptions: number }> }
  }
  assert.equal(metricsQueryJson.slo.firstPlay.succeeded, 1)
  assert.equal(metricsQueryJson.slo.cache.hits, 1)
  assert.equal(metricsQueryJson.slo.sources.find((s) => s.sourceId === 'tx-trial')?.previewInterceptions, 1)

  // 5. /metrics with Accept: application/json -> JSON
  const metricsAcceptJsonRes = await fetch(`${origin}/metrics`, {
    headers: { Accept: 'application/json' },
  })
  assert.equal(metricsAcceptJsonRes.status, 200)
  assert.match(metricsAcceptJsonRes.headers.get('content-type') ?? '', /application\/json/)

  // 6. /api/diagnostics/slo -> JSON snapshot for UI
  const sloRes = await fetch(`${origin}/api/diagnostics/slo`)
  assert.equal(sloRes.status, 200)
  assert.match(sloRes.headers.get('content-type') ?? '', /application\/json/)
  const sloJson = (await sloRes.json()) as { slo: { ttfa: { p50Ms: number } } }
  assert.equal(sloJson.slo.ttfa.p50Ms, 210)
})

test('registerObservabilityRoutes precedes static-file middleware in production stack without CORS', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-obs-prod-'))
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  const app = new Koa()
  const router = new Router({ prefix: '/api' })
  router.get('/ping', (ctx) => {
    ctx.body = 'pong'
  })

  // Mirrors production createServerApp (cors.enabled = false): reqInit -> streamBody -> staticFile -> router.routes() -> allowedMethods()
  app.use(async (_ctx, next) => next())
  app.use(async (_ctx, next) => next())
  app.use(async (ctx, next) => {
    if (!ctx.path.startsWith('/api')) return
    return next()
  })
  app.use(router.routes())
  app.use(router.allowedMethods())

  registerObservabilityRoutes(app, {
    tracker: new PlaybackSloTracker(),
    attachDiagnosticsBridge: false,
    health: {
      checkSqlite: async () => true,
      getCacheDir: () => tempDir,
      getCacheStats: () => ({ entries: 0, totalBytes: 0, quotaBytes: 1024 }),
      checkWorkers: async () => ({
        extensionWorkerReady: true,
        catalogReady: true,
        resourceSourceCount: 1,
        crashMessage: null,
      }),
    },
  })

  const { origin, close } = await startTestServer(app)
  t.after(close)

  const health = await fetch(`${origin}/healthz`)
  assert.equal(health.status, 200)
  assert.equal(((await health.json()) as { status: string }).status, 'ok')

  const metrics = await fetch(`${origin}/metrics`)
  assert.equal(metrics.status, 200)
  assert.equal(metrics.headers.get('content-type'), PROMETHEUS_CONTENT_TYPE)

  const apiPing = await fetch(`${origin}/api/ping`)
  assert.equal(apiPing.status, 200)
  assert.equal(await apiPing.text(), 'pong')
})

test('registerObservabilityRoutes preserves security headers and rate-limit middleware between cors and static-file', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-obs-sec-'))
  t.after(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  const app = new Koa()
  const router = new Router({ prefix: '/api' })
  const seenByRateLimiter: string[] = []

  // Mirrors stack with CORS + securityHeaders + rateLimiter mounted between cors and static-file.
  const cors: Koa.Middleware = async (ctx, next) => {
    ctx.set('Access-Control-Allow-Origin', '*')
    await next()
  }
  const securityHeaders: Koa.Middleware = async (ctx, next) => {
    ctx.set('X-Content-Type-Options', 'nosniff')
    await next()
  }
  const rateLimiter: Koa.Middleware = async (ctx, next) => {
    seenByRateLimiter.push(ctx.path)
    ctx.set('X-RateLimit-Checked', '1')
    await next()
  }
  const staticFileCatchAll: Koa.Middleware = async (ctx, next) => {
    if (!ctx.path.startsWith('/api')) return
    await next()
  }

  app.use(async (_ctx, next) => next())
  app.use(cors)
  app.use(securityHeaders)
  app.use(rateLimiter)
  app.use(async (_ctx, next) => next()) // streamBody
  app.use(staticFileCatchAll)
  app.use(router.routes())
  app.use(router.allowedMethods())

  registerObservabilityRoutes(app, {
    tracker: new PlaybackSloTracker(),
    attachDiagnosticsBridge: false,
    health: {
      checkSqlite: async () => true,
      getCacheDir: () => tempDir,
      getCacheStats: () => ({ entries: 0, totalBytes: 0, quotaBytes: 1024 }),
      checkWorkers: async () => ({
        extensionWorkerReady: true,
        catalogReady: true,
        resourceSourceCount: 1,
        crashMessage: null,
      }),
    },
  })

  const { origin, close } = await startTestServer(app)
  t.after(close)

  for (const endpoint of ['/healthz', '/metrics', '/api/diagnostics/slo']) {
    const res = await fetch(`${origin}${endpoint}`)
    assert.equal(res.status, 200, `expected 200 for ${endpoint}`)
    assert.equal(res.headers.get('access-control-allow-origin'), '*', `CORS missing on ${endpoint}`)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `security header missing on ${endpoint}`)
    assert.equal(res.headers.get('x-ratelimit-checked'), '1', `rate limiter skipped on ${endpoint}`)
  }

  assert.deepEqual(seenByRateLimiter, ['/healthz', '/metrics', '/api/diagnostics/slo'])
})
