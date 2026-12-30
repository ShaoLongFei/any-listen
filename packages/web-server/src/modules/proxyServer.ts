import { logs } from '@any-listen/app/modules/logs'
import { proxyDownloadAsset, proxyRequest, proxyRequestByUrl, getProxyUrlKey } from '@any-listen/app/modules/proxyServer'
import { DOWNLOAD_ASSET_PATH, PROXY_SERVER_PATH, PROXY_URL_PATH, PROXY_URL_KEY_COOKIE_NAME } from '@any-listen/common/constants'
import type Router from '@koa/router'

import { authConnect } from './ipc/auth'
import { playbackSloTracker } from './observability/playbackSloTracker'

const DOWNLOAD_ASSET_PATH_PREFIX = `${DOWNLOAD_ASSET_PATH}/`

const sendKoaProxyResult = (
  ctx: Parameters<Parameters<Router<unknown, AnyListen.RequestContext>['get']>[1]>[0],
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
      logs.ProxyService.logcat.warn(`invalid header: ${k}`, v, e)
    }
  }
  ctx.body = result.body
}

export const registerProxyRouter = (router: Router<unknown, AnyListen.RequestContext>) => {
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
  router.get(`${PROXY_SERVER_PATH}/:name`, async (ctx, next) => {
    const result = await proxyRequest(ctx.params.name, ctx.headers)
    if (result?.cacheStatus === 'legacy') {
      playbackSloTracker.recordCacheAccess(true)
    } else if (result?.cacheStatus === 'upstream') {
      playbackSloTracker.recordCacheAccess(false)
    }
    sendKoaProxyResult(ctx, result)
  })
  router.get('/proxyUrlToken', async (ctx, next) => {
    const keyInfo = await authConnect(ctx.req).catch(() => null)
    if (!keyInfo) {
      ctx.status = 401
      ctx.body = 'Unauthorized'
      return
    }
    ctx.cookies.set(PROXY_URL_KEY_COOKIE_NAME, await getProxyUrlKey(), {
      httpOnly: true,
      sameSite: 'strict',
      // maxAge: 36500 * 24 * 3600 * 1000,
      maxAge: 0,
    })
    ctx.status = 200
    ctx.body = 'OK'
  })
  router.get(`${PROXY_URL_PATH}/:url`, async (ctx, next) => {
    if (import.meta.env.PROD) {
      if (ctx.cookies.get(PROXY_URL_KEY_COOKIE_NAME) !== (await getProxyUrlKey())) {
        ctx.status = 403
        ctx.body = 'Forbidden'
        return
      }
    }
    try {
      const result = await proxyRequestByUrl(ctx.params.url, ctx.headers)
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
          logs.ProxyService.logcat.warn(`invalid header: ${k}`, v, e)
        }
      }
      ctx.body = result.body
    } catch (err) {
      logs.ProxyService.logcat.error(
        `proxyRequestByUrl error, url: ${ctx.params.url}, headers: ${JSON.stringify(ctx.headers)}`,
        err
      )
      ctx.status = 500
      ctx.body = 'Internal Server Error'
    }
  })
}
