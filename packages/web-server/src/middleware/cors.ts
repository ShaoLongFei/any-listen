import cors from '@koa/cors'
import type Koa from 'koa'

export const createCorsOriginHandler = (whitelist: readonly string[]) => {
  if (!whitelist.length) {
    // Never reflect arbitrary Origin headers with credentials: true when no whitelist is configured.
    return () => ''
  }
  return (ctx: Koa.Context) => (ctx.header.origin && whitelist.includes(ctx.header.origin) ? ctx.header.origin : '')
}

export default () => {
  const whitelist = global.anylisten.config['cors.whitelist']
  const handle = createCorsOriginHandler(whitelist)

  return cors({
    origin: handle,
    credentials: true,
    exposeHeaders: ['token'],
    maxAge: 86400,
  })
}
