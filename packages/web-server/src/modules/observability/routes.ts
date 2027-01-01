import { sourceDiagnostics } from '@koda/app/modules/resources/sourceDiagnostics'
import { isPrivateOrLocalClientIp } from '@koda/nodejs/ssrf'
import type Koa from 'koa'

import { runHealthChecks, type HealthCheckDeps, type HealthCheckResult } from './healthCheck'
import { playbackSloTracker, type PlaybackSloTracker } from './playbackSloTracker'
import {
  collectRuntimeMetrics,
  formatMetricsJson,
  formatPrometheusMetrics,
  PROMETHEUS_CONTENT_TYPE,
  type RuntimeMetricsSnapshot,
} from './prometheusFormatter'

export interface ObservabilityRouteDeps {
  tracker?: PlaybackSloTracker
  health?: HealthCheckDeps
  runHealthCheck?: () => Promise<HealthCheckResult>
  getRuntimeMetrics?: () => RuntimeMetricsSnapshot
  now?: () => Date
  /** Disable auto-attaching the global sourceDiagnostics bridge (useful in isolated unit tests). */
  attachDiagnosticsBridge?: boolean
}

let detachGlobalBridge: (() => void) | null = null

export const attachSourceDiagnosticsBridge = (tracker: PlaybackSloTracker = playbackSloTracker): (() => void) => {
  return sourceDiagnostics.subscribe((event) => {
    tracker.ingestDiagnosticEvent(event)
  })
}

const wantsJsonResponse = (ctx: Koa.Context): boolean => {
  const format = typeof ctx.query.format === 'string' ? ctx.query.format.toLowerCase() : ''
  if (format === 'json') return true
  if (format === 'prometheus' || format === 'text') return false
  const accept = (ctx.headers.accept ?? '').toLowerCase()
  return accept.includes('application/json') && !accept.includes('text/plain')
}

const isRouterDispatchMiddleware = (fn: Koa.Middleware): boolean =>
  fn.name === 'dispatch' || (typeof fn === 'function' && 'router' in fn && Boolean((fn as { router?: unknown }).router))

const insertMiddlewareBeforeStatic = (app: Koa, middleware: Koa.Middleware): void => {
  if (app.middleware.length === 0) {
    app.use(middleware)
    return
  }

  // Insert directly before static-file middleware (which sits right before @koa/router) so
  // reqInit, logHttp, cors, securityHeaders, and rateLimiter all run ahead of observability
  // routes in both CORS-enabled and CORS-disabled stacks.
  const routerDispatchIdx = app.middleware.findIndex(isRouterDispatchMiddleware)
  if (routerDispatchIdx > 0) {
    app.middleware.splice(routerDispatchIdx - 1, 0, middleware)
    return
  }

  // Fallback when no router dispatch middleware is present: insert after @koa/cors if mounted.
  const corsIdx = app.middleware.findIndex((fn) => fn.name === 'cors')
  if (corsIdx !== -1) {
    app.middleware.splice(corsIdx + 1, 0, middleware)
    return
  }

  app.use(middleware)
}

export const registerObservabilityRoutes = (app: Koa, deps: ObservabilityRouteDeps = {}): (() => void) => {
  const tracker = deps.tracker ?? playbackSloTracker
  const getHealth = deps.runHealthCheck ?? (() => runHealthChecks(deps.health))
  const getRuntime = deps.getRuntimeMetrics ?? (() => collectRuntimeMetrics(deps.health?.getUptimeSec))
  const now = deps.now ?? (() => new Date())

  let localDetach: (() => void) | null = null
  const shouldAttach = deps.attachDiagnosticsBridge ?? tracker === playbackSloTracker
  if (shouldAttach) {
    if (tracker === playbackSloTracker) {
      if (!detachGlobalBridge) {
        detachGlobalBridge = attachSourceDiagnosticsBridge(tracker)
      }
    } else {
      localDetach = attachSourceDiagnosticsBridge(tracker)
    }
  }

  const observabilityMiddleware: Koa.Middleware = async (ctx, next) => {
    if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
      return next()
    }

    if (ctx.path === '/healthz') {
      const health = await getHealth()
      ctx.set('Cache-Control', 'no-store')
      ctx.status = health.status === 'ok' ? 200 : 503
      ctx.type = 'application/json; charset=utf-8'
      ctx.body = health
      return
    }

    if (ctx.path === '/metrics' || ctx.path === '/api/diagnostics/slo') {
      const clientIp = (ctx as { userIp?: string }).userIp || ctx.ip || ctx.req.socket?.remoteAddress
      if (!isPrivateOrLocalClientIp(clientIp)) {
        ctx.set('Cache-Control', 'no-store')
        ctx.status = 403
        ctx.type = 'text/plain; charset=utf-8'
        ctx.body = 'Forbidden'
        return
      }
    }

    if (ctx.path === '/metrics') {
      const currentDate = now()
      const slo = tracker.snapshot(currentDate.getTime())
      const runtime = getRuntime()
      ctx.set('Cache-Control', 'no-store')
      ctx.status = 200
      if (wantsJsonResponse(ctx)) {
        ctx.type = 'application/json; charset=utf-8'
        ctx.body = formatMetricsJson(slo, runtime, currentDate.toISOString())
      } else {
        ctx.type = PROMETHEUS_CONTENT_TYPE
        ctx.body = formatPrometheusMetrics(slo, runtime)
      }
      return
    }

    if (ctx.path === '/api/diagnostics/slo') {
      const currentDate = now()
      const slo = tracker.snapshot(currentDate.getTime())
      const runtime = getRuntime()
      ctx.set('Cache-Control', 'no-store')
      ctx.status = 200
      ctx.type = 'application/json; charset=utf-8'
      ctx.body = formatMetricsJson(slo, runtime, currentDate.toISOString())
      return
    }

    return next()
  }

  insertMiddlewareBeforeStatic(app, observabilityMiddleware)

  return () => {
    if (localDetach) {
      localDetach()
      localDetach = null
    }
  }
}
