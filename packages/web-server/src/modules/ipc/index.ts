import { IPC_CODE } from '@koda/common/constants'
import type Router from '@koa/router'

import { getLoginPassword, getServerId } from '@/shared/data'

import { authSession } from './auth'

export const registerIpcRouter = (router: Router<unknown, Koda.RequestContext>) => {
  router.get('/ipc/hello', async (ctx) => {
    ctx.body = IPC_CODE.helloMsg
  })
  router.get('/ipc/id', async (ctx) => {
    ctx.body = IPC_CODE.idPrefix + getServerId()
  })
  router.post('/auth/session', async (ctx) => {
    await authSession(ctx, getLoginPassword())
  })
}
