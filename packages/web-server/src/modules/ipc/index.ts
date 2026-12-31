import { IPC_CODE } from '@koda/common/constants'
import type Router from '@koa/router'

import { getLoginPassword, getServerId } from '@/shared/data'

import { authCode } from './auth'

export const registerIpcRouter = (router: Router<unknown, Koda.RequestContext>) => {
  router.get('/ipc/hello', async (ctx, next) => {
    ctx.body = IPC_CODE.helloMsg
  })
  router.get('/ipc/id', async (ctx, next) => {
    ctx.body = IPC_CODE.idPrefix + getServerId()
  })
  router.post('/ipc/ah', async (ctx, next) => {
    await authCode(ctx, getLoginPassword())
  })
}
