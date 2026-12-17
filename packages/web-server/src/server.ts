import Koa from 'koa'

import createCors from './middleware/cors'
import logHttp from './middleware/log-http'
import reqInit from './middleware/req-init'
import staticFile from './middleware/static-file'
import streamBody from './middleware/stream-body'
import router from './modules'

export const createServerApp = (config: AnyListen.Config) => {
  const app = new Koa()
  app.use(reqInit())
  if (config.httpLog) app.use(logHttp)
  if (config['cors.enabled']) app.use(createCors())
  app.use(streamBody)
  app.use(staticFile)
  app.use(router.routes())
  app.use(router.allowedMethods())
  return app
}
