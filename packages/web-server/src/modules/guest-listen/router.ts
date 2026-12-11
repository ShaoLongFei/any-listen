import { Readable } from 'node:stream'
import type { Middleware } from 'koa'

type Handle = (method: string, target: string, signal: AbortSignal) => Promise<Response>
export function guestRoutes(handle: Handle, assets: Record<string, string>, serverId: string): Middleware {
  let active = 0
  return async (ctx, next) => {
    // ?device=1 selects the original renderer, never an authentication mechanism.
    if (ctx.path === '/' && ctx.query.device !== '1' && ctx.method === 'GET') {
      ctx.type = 'html'
      ctx.set('Cache-Control', 'no-store')
      ctx.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
      ctx.set('Referrer-Policy', 'no-referrer')
      ctx.body = assets.page.replace('__DEVICE_KEY__', /^[a-zA-Z0-9-]{1,80}$/.test(serverId) ? serverId : '')
      return
    }
    if (!ctx.path.startsWith('/guest/')) return next()
    ctx.set('X-Content-Type-Options', 'nosniff')
    ctx.set('Cross-Origin-Resource-Policy', 'same-origin')
    ctx.set('Cache-Control', 'no-store')
    if (ctx.method !== 'GET') { ctx.status = 405; return }
    if (ctx.url === '/guest/player.js' || ctx.url === '/guest/player.css') {
      const script = ctx.url.endsWith('.js')
      ctx.type = script ? 'application/javascript' : 'text/css'
      ctx.body = script ? assets.script : assets.style
      return
    }
    // Hold a slot until transmission ends, including slow readers, not only until provider completion.
    if (active >= 4) { ctx.status = 429; return }
    active++
    const controller = new AbortController()
    const abort = () => controller.abort()
    const release = () => {
      if (!ctx.res.writableFinished) abort()
      ctx.req.off('aborted', abort)
      ctx.res.off('close', release)
      ctx.res.off('finish', release)
      active--
    }
    ctx.req.once('aborted', abort)
    ctx.res.once('close', release)
    ctx.res.once('finish', release)
    try {
      const response = await handle(ctx.method, ctx.url, controller.signal)
      if (ctx.res.destroyed) return
      response.headers.forEach((v, k) => ctx.set(k, v))
      ctx.body = response.body ? Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]) : Buffer.alloc(0)
      ctx.status = response.status
    } catch { ctx.body = Buffer.alloc(0); ctx.status = 502 }
  }
}
