import type { IpcMessagePayload } from '@koda/app/utils/boundarySchemas'
import { createSharedMainHandlers } from '@koda/host-core/handlers'
import { createMessage2Call } from 'message2call'

import { setSystemMode } from '@/app/app'
import { webHostAdapter } from '@/app/hostAdapter'
import { runWithAccountContext } from '@/app/shared/accountContext'
import { ensureAccountStoresHydrated, isAccountStoresHydrated } from '@/app/shared/store'
import { sharedHostModules } from '@/app/sharedHostModules'
import { socketEvent } from '@/modules/ipc/event'
import type { ServerSocketWinMain } from '@/modules/ipc/websocket'
import { getClientInfos } from '@/shared/data'
import { appLog } from '@/shared/log4js'

import { createExposeApp } from './app'

export type ExposeClientFunctions = Koda.IPC.WebServerRpcActions<ServerSocketWinMain>

export const createWebMainExposeObj = (): ExposeClientFunctions => ({
  ...createSharedMainHandlers(webHostAdapter, sharedHostModules),
  ...createExposeApp({
    setSystemMode,
    getClientInfos,
    removeSession: (clientId) => socketEvent.remove_session(clientId),
  }),
})

let isInitialized = false
export const init = () => {
  if (isInitialized) return
  isInitialized = true

  const exposeObj: ExposeClientFunctions = createWebMainExposeObj()

  socketEvent.on('new_socket', (socket) => {
    if (socket.winType != 'main') return
    const msg2call = createMessage2Call<Koda.IPC.ClientCommonActions>({
      exposeObj,
      timeout: 0,
      isSendErrorStack: import.meta.env.DEV,
      sendMessage(data) {
        socket.sendMessage(data)
      },
      onCallBeforeParams(rawArgs) {
        return [socket, ...rawArgs]
      },
      onError(error, path, groupName) {
        if (error?.message === 'destroy' || error?.message === 'disconnected') return
        const name = groupName ?? ''
        appLog.error(`call ${name} ${path.join('.')} error:`, error)
      },
    })
    socket.remote = msg2call.remote
    socket.remoteQueuePlayer = msg2call.createRemoteGroup('player', { queue: true, timeout: 0 })
    socket.remoteQueueList = msg2call.createRemoteGroup('list', { queue: true, timeout: 0 })
    socket.remoteQueueDislike = msg2call.createRemoteGroup('dislike', { queue: true, timeout: 0 })
    socket.remoteQueueDownload = msg2call.createRemoteGroup('download', { queue: true, timeout: 0 })
    socket.remoteQueueExtension = msg2call.createRemoteGroup('extension_q', { queue: true, timeout: 0 })
    socket.remoteExtension = msg2call.createRemoteGroup('extension', { timeout: 60_000 })
    let closed = false
    let messageQueue: IpcMessagePayload[] = []
    let draining = false

    const dispatchMessage = (message: IpcMessagePayload) => {
      if (closed) return
      runWithAccountContext(socket.keyInfo.accountId, () => {
        msg2call.message(message)
      })
    }

    const drainQueue = () => {
      if (draining || closed) return
      draining = true
      void ensureAccountStoresHydrated(socket.keyInfo.accountId)
        .catch((err) => {
          appLog.error('hydrateAccountStores error:', err)
        })
        .finally(() => {
          draining = false
          if (closed) {
            messageQueue = []
            return
          }
          while (messageQueue.length > 0) {
            if (!isAccountStoresHydrated(socket.keyInfo.accountId)) {
              drainQueue()
              return
            }
            const next = messageQueue.shift()
            if (next !== undefined) dispatchMessage(next)
          }
        })
    }

    // Begin hydrating all account-scoped KV stores immediately on socket connect.
    void ensureAccountStoresHydrated(socket.keyInfo.accountId).catch((err) => {
      appLog.error('prefetch hydrateAccountStores error:', err)
    })

    socket.onMessage = (message) => {
      if (closed) return
      if (messageQueue.length === 0 && !draining && isAccountStoresHydrated(socket.keyInfo.accountId)) {
        dispatchMessage(message)
        return
      }
      messageQueue.push(message)
      drainQueue()
    }
    socket.onClose(() => {
      closed = true
      messageQueue = []
      msg2call.destroy()
    })
  })
}
