import type Koa from 'koa'

import {
  createRateLimiterMiddleware,
  type RateLimiterMiddlewareOptions,
  type SlidingWindowRateLimiter,
} from './rateLimiter'
import { createSecurityHeadersMiddleware, type SecurityHeadersOptions } from './securityHeaders'

export interface SecurityMiddlewareOptions {
  headers?: SecurityHeadersOptions
  rateLimit?: RateLimiterMiddlewareOptions
}

export interface RegisteredSecurityMiddleware {
  limiter: SlidingWindowRateLimiter
  dispose: () => void
}

const LEADING_INFRA_MIDDLEWARE_NAMES = new Set(['reqInitMiddleware', 'logHttpMiddleware', 'cors'])

/**
 * Registers security headers and sliding-window rate limiting middleware on a Koa app.
 *
 * When invoked on an app already populated by `createServerApp()`, this splices both
 * middlewares immediately after request-init / logging / CORS (and before static files
 * and route handlers) so that `ctx.userIp` is available and every response—including
 * static assets, API routes, and 429s—receives full security protection.
 */
export const registerSecurityMiddleware = (
  app: Koa,
  options: SecurityMiddlewareOptions = {}
): RegisteredSecurityMiddleware => {
  const securityHeadersMiddleware = createSecurityHeadersMiddleware(options.headers)
  const { middleware: rateLimiterMiddleware, limiter } = createRateLimiterMiddleware(options.rateLimit)

  if (app.middleware.length === 0) {
    app.use(securityHeadersMiddleware)
    app.use(rateLimiterMiddleware)
  } else {
    let insertIdx = 0
    while (
      insertIdx < app.middleware.length &&
      LEADING_INFRA_MIDDLEWARE_NAMES.has(app.middleware[insertIdx]?.name ?? '')
    ) {
      insertIdx += 1
    }
    app.middleware.splice(insertIdx, 0, securityHeadersMiddleware, rateLimiterMiddleware)
  }

  return {
    limiter,
    dispose: () => limiter.dispose(),
  }
}

export { createRateLimiterMiddleware, SlidingWindowRateLimiter } from './rateLimiter'
export {
  createSecurityHeadersMiddleware,
  DEFAULT_CONTENT_SECURITY_POLICY,
  DEFAULT_FRAME_OPTIONS,
  DEFAULT_PERMISSIONS_POLICY,
  DEFAULT_REFERRER_POLICY,
} from './securityHeaders'
export {
  assertSafeProxyUrl,
  attachStreamRelease,
  fetchSafeProxyStream,
  isBlockedHostname,
  isBlockedIp,
  ProxyConcurrencyLimiter,
  SsrfBlockedError,
} from './ssrfGuard'
