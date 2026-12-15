import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Koa from 'koa'
import { getProxyUrlKey } from '@any-listen/app/modules/proxyServer'
import { API_PREFIX, PROXY_SERVER_PATH, PROXY_URL_KEY_COOKIE_NAME } from '@any-listen/common/constants'

import createCors from './middleware/cors'
import logHttp from './middleware/log-http'
import reqInit from './middleware/req-init'
import staticFile from './middleware/static-file'
import streamBody from './middleware/stream-body'
import router from './modules'
import { createGuestHandler } from './modules/guest-listen/handler.mjs'
import { guestRoutes } from './modules/guest-listen/router'
import journalTokens from '@any-listen/theme/journal-tokens.css?raw'
import page from './modules/guest-listen/guest.html?raw'
import script from './modules/guest-listen/guest.js?raw'
import style from './modules/guest-listen/guest.css?raw'
import { getServerId } from './shared/data'
import { PUBLIC_RESOURCE_PATH } from './shared/constants'

export const createServerApp = (config: AnyListen.Config) => {
  const app = new Koa()
  app.use(reqInit())
  if (config['guest.enabled'] === true) {
    // Load only the packaged, pinned runtime. Failure never falls back to the owner worker.
    const entry = pathToFileURL(path.join(__dirname, 'provider.mjs')).href
    const ready = import(/* @vite-ignore */ entry).then(async ({ createGuestRuntime }) => {
      const runtime = await createGuestRuntime(__dirname, { publicDnsServers: config['guest.publicDnsServers'] ?? [] })
      const close = () => { void runtime.close() }
      process.once('SIGINT', close)
      process.once('SIGTERM', close)
      return createGuestHandler({ enabled: true, providers: runtime.providers })
    }).catch(() => null)
    app.use(guestRoutes(async (method, target, signal) => {
      const handle = await ready
      return handle ? handle(method, target, signal) : new Response(null, { status: 503 })
    }, { page, script, style: `${journalTokens}\n${style}` }, getServerId()))
    // Owner-generated media and proxy handles are not guest capabilities.
    app.use(async (ctx, next) => {
      const pathname = ctx.path.toLowerCase()
      if ((pathname.startsWith(PUBLIC_RESOURCE_PATH + '/') || pathname.startsWith(API_PREFIX + PROXY_SERVER_PATH + '/')) &&
        ctx.cookies.get(PROXY_URL_KEY_COOKIE_NAME) !== await getProxyUrlKey()) { ctx.status = 403; return }
      await next()
    })
  }
  if (config.httpLog) app.use(logHttp)
  if (config['cors.enabled']) app.use(createCors())
  app.use(streamBody)
  app.use(staticFile)
  app.use(router.routes())
  app.use(router.allowedMethods())
  return app
}
