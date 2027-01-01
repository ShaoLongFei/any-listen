import type { IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'

import { parseRawIpcJsonFrame, type IpcMessagePayload } from '@koda/app/utils/boundarySchemas'
import { IPC_CLOSE_CODE } from '@koda/common/constants'
import type WS from 'ws'
import { WebSocketServer } from 'ws'

import { getCurrentAccountId } from '@/app/shared/accountContext'
import { removeClientInfo } from '@/shared/data'
import { appLog } from '@/shared/log4js'

import { playbackSloTracker } from '../observability/playbackSloTracker'
import { authConnect, selectWsSubprotocol } from './auth'
import { socketEvent } from './event'

export interface KeyInfo {
  clientId: string
  accountId: string
  timestamp: number
}
export interface Status {
  status: boolean
  message: string
  address: string[]
  devices: KeyInfo[]
}
interface ServerSocketBase extends WS.WebSocket {
  aliveTime: number
  isReady: boolean
  isInited: boolean
  keyInfo: KeyInfo

  sendMessage: (message: unknown) => void
  onMessage?: (message: IpcMessagePayload) => void
  onClose: (handler: (err: Error) => void | Promise<void>) => () => void
  broadcast: (handler: (client: ServerSocket) => void) => void
}
export interface ServerSocketWinMain extends ServerSocketBase {
  winType: 'main' | 'desktopLyric'
  remote: Koda.IPC.ClientICPCommonActions
  remoteQueuePlayer: Koda.IPCPlayer.ClientIPCActions
  remoteQueueList: Koda.IPCList.ClientIPCActions
  remoteQueueDislike: Koda.IPCDislikeList.ClientIPCActions
  remoteQueueDownload: Koda.IPCDownload.ClientIPCActions
  remoteQueueExtension: Koda.IPCExtension.ClientIPCActions
  remoteExtension: Koda.IPCExtension.ClientIPCActions
}
export type ServerSocket = ServerSocketWinMain

type SocketServer = WS.Server<ServerSocket>
const host = 'http://localhost'

const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024

export { selectWsSubprotocol }

const wss: SocketServer = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_WS_PAYLOAD_BYTES,
  handleProtocols: selectWsSubprotocol,
})

const winTypes: Koda.IPC.WinType[] = ['main', 'desktopLyric'] as const
const handleConnection = async (socket: ServerSocket, request: IncomingMessage) => {
  const queryData = new URL(request.url!, host).searchParams
  const winType = queryData.get('t') as Koda.IPC.WinType | null
  if (!winType || !winTypes.includes(winType)) {
    socket.close(IPC_CLOSE_CODE.failed)
    return
  }
  socket.winType = winType
  socket.isInited = false
  socketEvent.new_socket(socket)
  socket.isReady = true
}
function noop() {}

wss.on('connection', (socket, request) => {
  socket.on('error', (err) => {
    appLog.warn('websocket error:', err.message)
  })
  playbackSloTracker.recordWsConnect(socket.keyInfo?.clientId)
  socket.isReady = false
  socket.aliveTime = performance.now()
  socket.on('pong', () => {
    socket.aliveTime = performance.now()
  })

  let closeEvents: Array<(err: Error) => void | Promise<void>> = []
  let disconnected = false

  socket.addEventListener('message', ({ data }) => {
    if (typeof data != 'string') return
    socket.aliveTime = performance.now()
    const validated = parseRawIpcJsonFrame(data)
    if (!validated.ok) {
      appLog.error('invalid ipc message payload:', validated.error)
      socket.close(IPC_CLOSE_CODE.failed)
      return
    }
    socket.onMessage?.(validated.value)
  })
  socket.addEventListener('close', (event) => {
    playbackSloTracker.recordWsDisconnect(socket.keyInfo?.clientId)
    if (event.code == IPC_CLOSE_CODE.logout) {
      socketEvent.remove_session(socket.keyInfo.clientId)
    }
    const err = new Error('closed')
    try {
      for (const handler of closeEvents) void handler(err)
    } catch (err) {
      appLog.error((err as Error | null)?.message)
    }
    closeEvents = []
    disconnected = true
  })
  socket.sendMessage = function (message) {
    if (disconnected) throw new Error('disconnected')
    if (socket.readyState !== socket.OPEN) return
    let serialized: string
    try {
      serialized = JSON.stringify(message)
    } catch (err) {
      appLog.error('serialize message error:', err)
      socket.close(IPC_CLOSE_CODE.failed)
      return
    }
    socket.send(serialized, (err) => {
      if (err) appLog.warn('websocket send error:', err.message)
    })
  }
  socket.onClose = function (handler: (typeof closeEvents)[number]) {
    closeEvents.push(handler)
    return () => {
      const idx = closeEvents.indexOf(handler)
      if (idx !== -1) closeEvents.splice(idx, 1)
    }
  }
  socket.broadcast = function (handler) {
    for (const client of wss.clients) handler(client)
  }

  void handleConnection(socket, request)
})

socketEvent.on('remove_session', (id) => {
  removeClientInfo(id)
  for (const socket of wss.clients) {
    if (socket.keyInfo.clientId == id && socket.readyState != socket.CLOSED) {
      socket.close(IPC_CLOSE_CODE.logout)
    }
  }
})

const interval = setInterval(() => {
  const now = performance.now()
  wss.clients.forEach((socket) => {
    const diff = now - socket.aliveTime
    if (diff > 45_000) {
      appLog.info('alive check false')
      socket.terminate()
      return
    }

    if (diff > 15_000) {
      socket.ping(noop)
      socket.send('ping', noop)
    }
  })
}, 30_000)

wss.on('close', () => {
  clearInterval(interval)
})

const authConnection = (req: IncomingMessage, callback: (err: Error | null, keyInfo: KeyInfo | null) => void) => {
  authConnect(req)
    .then((keyInfo) => {
      callback(null, keyInfo)
    })
    .catch((err: Error) => {
      callback(err, null)
    })
}
function onSocketError(err: Error) {
  console.error(err)
}

export const onUpgrade = (request: IncomingMessage, socket: Socket, head: Buffer) => {
  socket.addListener('error', onSocketError)
  authConnection(request, (err, keyInfo) => {
    if (err) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    socket.removeListener('error', onSocketError)

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.keyInfo = keyInfo!
      wss.emit('connection', ws, request)
    })
  })
}

export const broadcast = (handler: (client: ServerSocket) => void) => {
  const accountId = getCurrentAccountId()
  for (const client of wss.clients) {
    if (client.readyState !== client.OPEN) continue
    if (accountId && client.keyInfo.accountId !== accountId) continue
    handler(client)
  }
}

export const broadcastAll = (handler: (client: ServerSocket) => void) => {
  for (const client of wss.clients) {
    if (client.readyState !== client.OPEN) continue
    handler(client)
  }
}

export const getSockets = () => {
  return Array.from(wss.clients.values())
}

export const destroySockets = () => {
  for (const client of wss.clients) client.close(IPC_CLOSE_CODE.normal)
}
