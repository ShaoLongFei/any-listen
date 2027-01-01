import {
  IPC_CLOSE_CODE,
  IPC_CODE,
  WS_AUTH_PROTOCOL_PREFIX,
  WS_IPC_PROTOCOL,
} from '@koda/common/constants'
import { dateFormat } from '@koda/common/utils'
import { createMessage2Call } from 'message2call'

import handleAuth from './auth'
import { removeAuthKey } from './data'
import { buildIPCUrlPath, log } from './utils'
import { wsEvent } from './wsEvent'

export interface KeyInfo {
  serverId: string
  token: string
  serverName: string
}
export interface UrlInfo {
  wsProtocol: string
  httpProtocol: string
  hostPath: string
  href: string
}
export interface Status {
  status: boolean
  message: string
}
export interface IPCSocket extends WebSocket {
  isReady: boolean
  data: {
    keyInfo: KeyInfo
    urlInfo: UrlInfo
    winType: Koda.IPC.WinType
  }

  onClose: (handler: (err: Error) => void | Promise<void>) => () => void
  logout: () => Promise<void>

  remote: Koda.IPC.WebServerRpc
  remoteQueuePlayer: Koda.IPCPlayer.ServerIPCActions
  remoteQueueList: Koda.IPCList.ServerIPCActions
  remoteQueueDislike: Koda.IPCDislikeList.ServerIPCActions
  remoteQueueDownload: Koda.IPCDownload.ServerIPCActions
  remoteQueueExtension: Koda.IPCExtension.CoreServerIPCActions
  remoteExtension: Koda.IPCExtension.CoreServerIPCActions & Pick<Koda.IPC.CoreRpc, 'executeCommand'>
}

let client: IPCSocket | null

let status: Status = {
  status: false,
  message: '',
}

export const sendSyncStatus = (newStatus: Status) => {
  status.status = newStatus.status
  status.message = newStatus.message
  console.log('ipc socket status:', status)
}

export const sendSyncMessage = (message: string) => {
  status.message = message
  console.log('ipc socket message:', message)
}

const heartbeatTools = {
  failedNum: 0,
  maxTryNum: 100000,
  stepMs: 3000,
  connectTimeout: null as number | null,
  pingTimeout: null as number | null,
  delayRetryTimeout: null as number | null,
  exposeObj: null as Koda.IPC.ClientIPCCommonActions<IPCSocket> | null,
  socket: null as IPCSocket | null,
  isError: false,
  heartbeat() {
    if (this.pingTimeout) clearTimeout(this.pingTimeout)
    this.pingTimeout = setTimeout(() => {
      client?.close()
    }, 46_000)
  },
  async reConnnect() {
    this.clearTimeout()
    if (!client) return

    if (++this.failedNum > this.maxTryNum) {
      this.failedNum = 0
      sendSyncStatus({
        status: false,
        message: 'Connect error',
      })
      throw new Error('connect error')
    }

    if (this.isError) {
      const refreshed = await handleAuth(client.data.urlInfo).catch((err: Error) => {
        console.log(err)
        if (err.message == IPC_CODE.msgAuthFailed) {
          wsEvent.logout()
          throw err
        }
        return null
      })
      if (refreshed && client) {
        client.data.keyInfo = refreshed
      }
    }

    const waitTime = Math.min(2000 + Math.floor(this.failedNum / 2) * this.stepMs, 60000)

    this.delayRetryTimeout = setTimeout(() => {
      this.delayRetryTimeout = null
      if (!client) return
      console.log(dateFormat(new Date()), 'reconnnect...')
      sendSyncStatus({
        status: false,
        message: `Try reconnnect... (${this.failedNum})`,
      })
      void connect(this.exposeObj!, client.data.urlInfo, client.data.keyInfo, client.data.winType)
    }, waitTime)
  },
  clearTimeout() {
    if (this.connectTimeout) {
      clearTimeout(this.connectTimeout)
      this.connectTimeout = null
    }
    if (this.delayRetryTimeout) {
      clearTimeout(this.delayRetryTimeout)
      this.delayRetryTimeout = null
    }
    if (this.pingTimeout) {
      clearTimeout(this.pingTimeout)
      this.pingTimeout = null
    }
  },
  handleOpen() {
    if (heartbeatTools.connectTimeout) {
      clearTimeout(heartbeatTools.connectTimeout)
      heartbeatTools.connectTimeout = null
    }
    console.log('open')
    heartbeatTools.failedNum = 0
    heartbeatTools.heartbeat()
  },
  handleMessage(_event: MessageEvent<unknown>) {
    heartbeatTools.heartbeat()
  },
  handleClose(event: CloseEvent) {
    console.log(event.code)
    switch (event.code) {
      case IPC_CLOSE_CODE.normal:
      case IPC_CLOSE_CODE.failed:
      case IPC_CLOSE_CODE.logout:
        return
    }
    void heartbeatTools.reConnnect()
  },
  handleError() {
    heartbeatTools.isError = true
  },
  connect(socket: IPCSocket, exposeObj: Koda.IPC.ClientIPCCommonActions<IPCSocket>) {
    console.log('heartbeatTools connect')
    this.disconnect()
    this.exposeObj = exposeObj
    this.connectTimeout = setTimeout(
      () => {
        this.connectTimeout = null
        if (client) {
          try {
            client.close(IPC_CLOSE_CODE.failed)
          } catch {}
        }
        if (++this.failedNum > this.maxTryNum) {
          this.failedNum = 0
          sendSyncStatus({
            status: false,
            message: 'Connect error',
          })
          throw new Error('connect error')
        }
        sendSyncStatus({
          status: false,
          message: 'Connect timeout, try reconnect...',
        })
        void this.reConnnect()
      },
      2 * 60 * 1000
    )
    // eslint-disable-next-line @typescript-eslint/unbound-method
    socket.addEventListener('open', this.handleOpen)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    socket.addEventListener('message', this.handleMessage)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    socket.addEventListener('close', this.handleClose)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    socket.addEventListener('error', this.handleError)
    this.socket = socket
  },
  disconnect() {
    this.clearTimeout()
    // eslint-disable-next-line @typescript-eslint/unbound-method
    this.socket?.removeEventListener('open', this.handleOpen)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    this.socket?.removeEventListener('message', this.handleMessage)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    this.socket?.removeEventListener('close', this.handleClose)
    // eslint-disable-next-line @typescript-eslint/unbound-method
    this.socket?.removeEventListener('error', this.handleError)
    this.socket = null
    this.isError = false
  },
}

export const connect = async (
  exposeObj: Koda.IPC.ClientIPCCommonActions<IPCSocket>,
  urlInfo: UrlInfo,
  keyInfo: KeyInfo,
  winType: Koda.IPC.WinType
) => {
  return new Promise<void>((resolve) => {
    client = new WebSocket(
      buildIPCUrlPath(urlInfo, `/socket?t=${winType}`, true),
      [WS_IPC_PROTOCOL, `${WS_AUTH_PROTOCOL_PREFIX}${keyInfo.token}`]
    ) as IPCSocket
    client.data = {
      keyInfo,
      urlInfo,
      winType,
    }

    let closeEvents: Array<(err: Error) => void | Promise<void>> = []
    let disconnected = true

    const message2read = createMessage2Call<Koda.IPC.WebServerRpc>({
      exposeObj,
      timeout: 0,
      isSendErrorStack: true,
      sendMessage(data) {
        if (disconnected) throw new Error('disconnected')
        try {
          client?.send(JSON.stringify(data))
        } catch (err) {
          log.error('send msg error: ', err)
          client?.close(IPC_CLOSE_CODE.failed)
        }
      },
      onCallBeforeParams(rawArgs) {
        return [client, ...rawArgs]
      },
      onError(error, path, groupName) {
        const name = groupName ?? ''
        log.error(`call ${name} ${path.join('.')} error:`, error)
      },
    })

    client.remote = message2read.remote
    client.remoteQueuePlayer = message2read.createRemoteGroup('player', { queue: true, timeout: 0 })
    client.remoteQueueList = message2read.createRemoteGroup('list', { queue: true, timeout: 0 })
    client.remoteQueueDislike = message2read.createRemoteGroup('dislike', { queue: true, timeout: 0 })
    client.remoteQueueDownload = message2read.createRemoteGroup('download', { queue: true, timeout: 0 })
    client.remoteQueueExtension = message2read.createRemoteGroup('extension_q', { queue: true, timeout: 0 })
    client.remoteExtension = message2read.createRemoteGroup('extension', { timeout: 60_000 })

    client.addEventListener('message', ({ data }) => {
      if (data == 'ping') return
      if (typeof data === 'string') {
        let syncData: unknown
        try {
          syncData = JSON.parse(data)
        } catch (err) {
          log.error('parse msg error: ', err)
          client?.close(IPC_CLOSE_CODE.failed)
          return
        }
        message2read.message(syncData)
      }
    })
    client.onClose = function (handler: (typeof closeEvents)[number]) {
      closeEvents.push(handler)
      return () => {
        const idx = closeEvents.indexOf(handler)
        if (idx !== -1) closeEvents.splice(idx, 1)
      }
    }
    client.logout = async function () {
      heartbeatTools.disconnect()
      await removeAuthKey(keyInfo.serverId)
      client?.close(IPC_CLOSE_CODE.logout)
    }

    const initMessage = 'Wait syncing...'
    client.addEventListener('open', () => {
      resolve()
      log.info('connect')
      client!.isReady = false
      disconnected = false
      wsEvent.connected(client!)
    })
    client.addEventListener('close', ({ code }) => {
      const err = new Error('closed')
      try {
        for (const handler of closeEvents) void handler(err)
      } catch (err) {
        log.error((err as Error | null)?.message)
      }
      closeEvents = []
      disconnected = true
      message2read.destroy()
      switch (code) {
        case IPC_CLOSE_CODE.normal:
          sendSyncStatus({
            status: false,
            message: '',
          })
          break
        case IPC_CLOSE_CODE.failed:
          if (!status.message || status.message == initMessage) {
            sendSyncStatus({
              status: false,
              message: 'Failed',
            })
          }
          break
        case IPC_CLOSE_CODE.logout:
          void removeAuthKey(keyInfo.serverId)
          wsEvent.logout()
          sendSyncStatus({
            status: false,
            message: 'Logout',
          })
          break
        case 1006:
          sendSyncStatus({
            status: false,
            message: 'Abnormal disconnection',
          })
          break
      }
      wsEvent.disconnected()
      console.log('closed')
    })
    client.addEventListener('error', (event) => {
      console.error(event)
    })

    heartbeatTools.connect(client, exposeObj)
  })
}

export const disconnect = async () => {
  if (!client) return
  log.info('disconnecting...')
  client.close(IPC_CLOSE_CODE.normal)
  client = null
  heartbeatTools.clearTimeout()
  heartbeatTools.failedNum = 0
}
