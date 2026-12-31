import type Koa from 'koa'

export interface RateLimitRule {
  name: string
  limit: number
  windowMs: number
}

export interface RateLimitDecision {
  allowed: boolean
  limit: number
  remaining: number
  resetAtMs: number
  retryAfterSeconds: number
}

export interface SlidingWindowStoreOptions {
  /** Hard upper bound on distinct IP+bucket entries kept in memory. */
  maxEntries?: number
  /** Periodic background sweep interval in milliseconds (0 disables timer). */
  cleanupIntervalMs?: number
  /** Injectable clock for deterministic unit tests. */
  now?: () => number
}

interface BucketEntry {
  timestamps: number[]
  windowMs: number
  lastSeenMs: number
}

const DEFAULT_MAX_ENTRIES = 10_000
const DEFAULT_CLEANUP_INTERVAL_MS = 60_000

export class SlidingWindowRateLimiter {
  readonly maxEntries: number
  private readonly now: () => number
  private readonly store = new Map<string, BucketEntry>()
  private cleanupTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: SlidingWindowStoreOptions = {}) {
    const configuredMax = options.maxEntries ?? DEFAULT_MAX_ENTRIES
    this.maxEntries = Number.isFinite(configuredMax) && configuredMax >= 1 ? Math.floor(configuredMax) : DEFAULT_MAX_ENTRIES
    this.now = options.now ?? (() => Date.now())

    const intervalMs = options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => {
        this.evictExpired()
      }, intervalMs)
      this.cleanupTimer.unref?.()
    }
  }

  get size(): number {
    return this.store.size
  }

  check(key: string, limit: number, windowMs: number): RateLimitDecision {
    const now = this.now()
    const cutoff = now - windowMs
    const existing = this.store.get(key)

    let timestamps: number[]
    if (existing) {
      // Refresh LRU position on access
      this.store.delete(key)
      timestamps = existing.timestamps
      let firstValidIdx = 0
      while (firstValidIdx < timestamps.length && timestamps[firstValidIdx] <= cutoff) {
        firstValidIdx += 1
      }
      if (firstValidIdx > 0) {
        timestamps = timestamps.slice(firstValidIdx)
      }
    } else {
      timestamps = []
      if (this.store.size >= this.maxEntries) {
        this.evictForCapacity(now)
      }
    }

    if (timestamps.length >= limit) {
      this.store.set(key, { timestamps, windowMs, lastSeenMs: now })
      const oldest = timestamps[0] ?? now
      const resetAtMs = oldest + windowMs
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now) / 1000))
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAtMs,
        retryAfterSeconds,
      }
    }

    timestamps.push(now)
    this.store.set(key, { timestamps, windowMs, lastSeenMs: now })

    const oldest = timestamps[0] ?? now
    const resetAtMs = oldest + windowMs
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - timestamps.length),
      resetAtMs,
      retryAfterSeconds: 0,
    }
  }

  evictExpired(now = this.now()): number {
    let removed = 0
    for (const [key, entry] of this.store) {
      const latest = entry.timestamps[entry.timestamps.length - 1]
      if (latest === undefined || latest <= now - entry.windowMs) {
        this.store.delete(key)
        removed += 1
      }
    }
    return removed
  }

  private evictForCapacity(now: number): void {
    // Pass 1: lazily remove expired entries up to a bounded scan
    let scanned = 0
    const maxScan = Math.min(this.store.size, 64)
    for (const [key, entry] of this.store) {
      scanned += 1
      const latest = entry.timestamps[entry.timestamps.length - 1]
      if (latest === undefined || latest <= now - entry.windowMs) {
        this.store.delete(key)
      }
      if (this.store.size < this.maxEntries || scanned >= maxScan) {
        break
      }
    }

    // Pass 2: hard LRU eviction so map size NEVER exceeds maxEntries
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value
      if (oldestKey === undefined) break
      this.store.delete(oldestKey)
    }
  }

  clear(): void {
    this.store.clear()
  }

  dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
      this.cleanupTimer = null
    }
    this.store.clear()
  }
}

export interface RateLimiterMiddlewareOptions extends SlidingWindowStoreOptions {
  /** Custom limiter instance (for testing or shared tracking). */
  limiter?: SlidingWindowRateLimiter
  /** Route-bucket rules (configurable windows for API/search/proxy/default). */
  rules?: {
    proxy?: Partial<Omit<RateLimitRule, 'name'>>
    search?: Partial<Omit<RateLimitRule, 'name'>>
    api?: Partial<Omit<RateLimitRule, 'name'>>
    default?: Partial<Omit<RateLimitRule, 'name'>>
  }
  /** Exact or prefix paths exempted from rate limiting (defaults to ['/healthz']). */
  exemptPaths?: readonly string[]
}

const DEFAULT_RULES: Record<'proxy' | 'search' | 'api' | 'default', RateLimitRule> = {
  proxy: { name: 'proxy', limit: 1200, windowMs: 60_000 },
  search: { name: 'search', limit: 180, windowMs: 60_000 },
  api: { name: 'api', limit: 600, windowMs: 60_000 },
  default: { name: 'default', limit: 1200, windowMs: 60_000 },
}

const DEFAULT_EXEMPT_PATHS = ['/healthz'] as const

const isExemptPath = (pathname: string, exemptPaths: readonly string[]): boolean => {
  for (const exempt of exemptPaths) {
    if (pathname === exempt || pathname.startsWith(`${exempt}/`)) {
      return true
    }
  }
  return false
}

const resolveRuleForPath = (
  pathname: string,
  rules: Record<'proxy' | 'search' | 'api' | 'default', RateLimitRule>
): RateLimitRule => {
  if (
    pathname.startsWith('/api/p_url') ||
    pathname.startsWith('/api/p_static') ||
    pathname.startsWith('/api/download-asset') ||
    pathname === '/api/proxyUrlToken'
  ) {
    return rules.proxy
  }
  if (pathname.startsWith('/api/search') || pathname === '/search') {
    return rules.search
  }
  if (pathname.startsWith('/api/') || pathname === '/api') {
    return rules.api
  }
  return rules.default
}

const extractClientIp = (ctx: Koa.Context): string => {
  const userIp = (ctx as Partial<AnyListen.RequestContext>).userIp
  if (typeof userIp === 'string' && userIp.length > 0) {
    return userIp
  }
  if (typeof ctx.ip === 'string' && ctx.ip.length > 0) {
    return ctx.ip
  }
  return ctx.socket?.remoteAddress || 'unknown'
}

export interface RateLimiterMiddlewareHandle {
  middleware: Koa.Middleware
  limiter: SlidingWindowRateLimiter
}

export const createRateLimiterMiddleware = (options: RateLimiterMiddlewareOptions = {}): RateLimiterMiddlewareHandle => {
  const limiter =
    options.limiter ??
    new SlidingWindowRateLimiter({
      maxEntries: options.maxEntries,
      cleanupIntervalMs: options.cleanupIntervalMs,
      now: options.now,
    })

  const rules: Record<'proxy' | 'search' | 'api' | 'default', RateLimitRule> = {
    proxy: {
      name: 'proxy',
      limit: options.rules?.proxy?.limit ?? DEFAULT_RULES.proxy.limit,
      windowMs: options.rules?.proxy?.windowMs ?? DEFAULT_RULES.proxy.windowMs,
    },
    search: {
      name: 'search',
      limit: options.rules?.search?.limit ?? DEFAULT_RULES.search.limit,
      windowMs: options.rules?.search?.windowMs ?? DEFAULT_RULES.search.windowMs,
    },
    api: {
      name: 'api',
      limit: options.rules?.api?.limit ?? DEFAULT_RULES.api.limit,
      windowMs: options.rules?.api?.windowMs ?? DEFAULT_RULES.api.windowMs,
    },
    default: {
      name: 'default',
      limit: options.rules?.default?.limit ?? DEFAULT_RULES.default.limit,
      windowMs: options.rules?.default?.windowMs ?? DEFAULT_RULES.default.windowMs,
    },
  }

  const exemptPaths = options.exemptPaths ?? DEFAULT_EXEMPT_PATHS

  const rateLimiterMiddleware: Koa.Middleware = async (ctx, next) => {
    const pathname = ctx.path || '/'
    if (isExemptPath(pathname, exemptPaths)) {
      return next()
    }

    const rule = resolveRuleForPath(pathname, rules)
    const clientIp = extractClientIp(ctx)
    const decision = limiter.check(`${rule.name}:${clientIp}`, rule.limit, rule.windowMs)

    ctx.set('X-RateLimit-Limit', String(decision.limit))
    ctx.set('X-RateLimit-Remaining', String(decision.remaining))
    ctx.set('X-RateLimit-Reset', String(Math.ceil(decision.resetAtMs / 1000)))

    if (!decision.allowed) {
      ctx.set('Retry-After', String(decision.retryAfterSeconds))
      ctx.status = 429
      ctx.body = {
        error: 'Too Many Requests',
        retryAfterSeconds: decision.retryAfterSeconds,
      }
      return
    }

    return next()
  }

  return {
    middleware: rateLimiterMiddleware,
    limiter,
  }
}

export default createRateLimiterMiddleware
