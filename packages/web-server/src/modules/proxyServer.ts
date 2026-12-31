import nodeProcess from 'node:process'

import { logs } from '@any-listen/app/modules/logs'
import { getProxyUrlKey, proxyDownloadAsset, proxyRequest } from '@any-listen/app/modules/proxyServer'
import {
  DOWNLOAD_ASSET_PATH,
  PROXY_SERVER_PATH,
  PROXY_URL_KEY_COOKIE_NAME,
  PROXY_URL_PATH,
} from '@any-listen/common/constants'
import type Router from '@koa/router'

import {
  attachStreamRelease,
  type DnsResolver,
  handleSafeProxyUrlRequest,
  ProxyConcurrencyLimiter,
  type SafeProxyTransport,
} from '../middleware/ssrfGuard'
import { authConnect } from './ipc/auth'
import { playbackSloTracker } from './observability/playbackSloTracker'

const DOWNLOAD_ASSET_PATH_PREFIX = `${DOWNLOAD_ASSET_PATH}/`

const parseEnvPositiveInt = (raw: string | undefined, fallback: number): number => {
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback
}

const sendKoaProxyResult = (
  ctx: Pick<AnyListen.RequestContext, 'status' | 'body' | 'set'>,
  result: Awaited<ReturnType<typeof proxyRequest>>
) => {
  if (!result) {
    ctx.status = 404
    ctx.body = 'Not Found'
    return
  }
  ctx.status = result.statusCode
  for (const [k, v] of Object.entries(result.headers)) {
    if (!v) continue
    try {
      ctx.set(k, v)
    } catch (e) {
      logs?.ProxyService?.logcat?.warn(`invalid header: ${k}`, v, e)
    }
  }
  ctx.body = result.body
}

export interface ProxyRouterOptions {
  concurrencyLimiter?: ProxyConcurrencyLimiter
  dnsResolver?: DnsResolver
  transport?: SafeProxyTransport
  maxRedirects?: number
  timeoutMs?: number
  requireUrlCookie?: boolean
}

export const registerProxyRouter = (
  router: Router<unknown, AnyListen.RequestContext>,
  options: ProxyRouterOptions = {}
) => {
  const limiter =
    options.concurrencyLimiter ??
    new ProxyConcurrencyLimiter({
      maxConcurrent: parseEnvPositiveInt(nodeProcess.env.PROXY_MAX_CONCURRENT_STREAMS, 128),
      retryAfterSeconds: parseEnvPositiveInt(nodeProcess.env.PROXY_RETRY_AFTER_SECONDS, 5),
    })

  const requireUrlCookie = options.requireUrlCookie ?? Boolean(import.meta.env?.PROD)

  router.get(`${DOWNLOAD_ASSET_PATH}/:kind/:fileKey`, async (ctx) => {
    const rawPath = (ctx.originalUrl || ctx.url || '').split('?')[0]
    const prefixIdx = rawPath.indexOf(DOWNLOAD_ASSET_PATH_PREFIX)
    const rawSegments = prefixIdx >= 0 ? rawPath.slice(prefixIdx + DOWNLOAD_ASSET_PATH_PREFIX.length).split('/') : []
    if (rawSegments.length !== 2 || !rawSegments[0] || !rawSegments[1]) {
      ctx.status = 404
      ctx.body = 'Not Found'
      return
    }
    const result = await proxyDownloadAsset(rawSegments[0], rawSegments[1], ctx.headers)
    sendKoaProxyResult(ctx, result)
  })
  router.get(`${PROXY_SERVER_PATH}/:name`, async (ctx) => {
    const release = limiter.acquire()
    if (!release) {
      ctx.set('Retry-After', String(limiter.retryAfterSeconds))
      ctx.status = 503
      ctx.body = 'Too Many Concurrent Proxy Streams'
      return
    }
    let handedOffToStream = false
    try {
      const result = await proxyRequest(ctx.params.name, ctx.headers)
      if (result?.cacheStatus === 'legacy') {
        playbackSloTracker.recordCacheAccess(true)
      } else if (result?.cacheStatus === 'upstream') {
        playbackSloTracker.recordCacheAccess(false)
      }
      if (result?.body) {
        handedOffToStream = true
        attachStreamRelease(result.body, ctx.res, release)
      }
      sendKoaProxyResult(ctx, result)
    } finally {
      if (!handedOffToStream) {
        release()
      }
    }
  })

  router.get('/proxyUrlToken', async (ctx) => {
    const keyInfo = await authConnect(ctx.req).catch(() => null)
    if (!keyInfo) {
      ctx.status = 401
      ctx.body = 'Unauthorized'
      return
    }
    ctx.cookies.set(PROXY_URL_KEY_COOKIE_NAME, await getProxyUrlKey(), {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 0,
    })
    ctx.status = 200
    ctx.body = 'OK'
  })

  router.get(`${PROXY_URL_PATH}/:url`, async (ctx) => {
    await handleSafeProxyUrlRequest(ctx, ctx.params.url, {
      limiter,
      dnsResolver: options.dnsResolver,
      transport: options.transport,
      maxRedirects: options.maxRedirects,
      timeoutMs: options.timeoutMs,
      authorizeRequest: requireUrlCookie
        ? async (reqCtx) => reqCtx.cookies.get(PROXY_URL_KEY_COOKIE_NAME) === (await getProxyUrlKey())
        : undefined,
      onWarn: (msg) => {
        logs?.ProxyService?.logcat?.warn(msg)
      },
      onError: (msg, err) => {
        logs?.ProxyService?.logcat?.error(`${msg}, headers: ${JSON.stringify(ctx.headers)}`, err)
      },
    })
  })
}
