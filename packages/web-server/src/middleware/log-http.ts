import { httpLog } from '@/shared/log4js'
// console.log('load http log module.')

const logHttpMiddleware = async (ctx: Koda.RequestContext, next: Koda.Next) => {
  const start = Date.now()
  await next()
  const ms = Date.now() - start
  httpLog.trace(`${ctx.method} - ${ctx.status} - ${ctx.userIp} - ${ms}ms - ${ctx.url}\n${ctx.headers['user-agent']}\n`)
}

export default logHttpMiddleware
