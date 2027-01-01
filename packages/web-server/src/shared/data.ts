import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { throttle } from '@koda/common/utils'
import { toSha512 } from '@koda/nodejs'

import { File } from './constants'
import { writeJsonAtomic, writeJsonAtomicSync } from './atomicJson'
import { startupLog } from './log4js'

export { writeJsonAtomic, writeJsonAtomicSync }

export const MAX_CLIENT_INFOS = 500

interface ServerInfo {
  serverId: string
  tokenSecret: string
  version: number
}
let serverInfoFilePath: string
let clientInfoFilePath: string
let serverInfo: ServerInfo
let serverInfoDirty = false
let clientInfosDirty = false

const saveServerInfoThrottle = throttle(() => {
  if (!serverInfoFilePath || !serverInfo) return
  serverInfoDirty = false
  void writeJsonAtomic(serverInfoFilePath, serverInfo).catch((err) => {
    serverInfoDirty = true
    console.error(err)
  })
})
const scheduleSaveServerInfo = () => {
  serverInfoDirty = true
  saveServerInfoThrottle()
}
const initServerInfo = () => {
  serverInfo = {
    serverId: randomUUID(),
    tokenSecret: toSha512(randomBytes(128)),
    version: 1,
  }
  scheduleSaveServerInfo()
}
export const initServerData = () => {
  serverInfoFilePath = path.join(global.anylisten.dataPath, File.serverInfoJSON)
  clientInfoFilePath = path.join(global.anylisten.dataPath, File.clientInfoJSON)
  if (fs.existsSync(serverInfoFilePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(serverInfoFilePath).toString()) as ServerInfo | null
      if (!data || typeof data != 'object') throw new Error('invalid content')
      serverInfo = data
      serverInfoDirty = false
    } catch (err) {
      startupLog.error(`failed to load server info (${serverInfoFilePath}), regenerating:`, err)
      fs.renameSync(serverInfoFilePath, `${serverInfoFilePath}.${Date.now()}.bak`)
      initServerInfo()
    }
  } else initServerInfo()
  if (fs.existsSync(clientInfoFilePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(clientInfoFilePath).toString()) as ClientInfo[]
      if (!Array.isArray(data)) throw new Error('invalid content')
      clientInfos = data
      clientInfosDirty = false
    } catch (err) {
      startupLog.error(`failed to load client info (${clientInfoFilePath}), resetting:`, err)
      fs.renameSync(clientInfoFilePath, `${clientInfoFilePath}.${Date.now()}.bak`)
      clientInfos = []
      scheduleSaveClientInfo()
    }
  } else {
    clientInfos = []
    scheduleSaveClientInfo()
  }
}

export const flushServerDataSync = () => {
  if (serverInfoDirty && serverInfoFilePath && serverInfo) {
    try {
      writeJsonAtomicSync(serverInfoFilePath, serverInfo)
      serverInfoDirty = false
    } catch (err) {
      console.error('Failed to flush server info:', err)
    }
  }
  if (clientInfosDirty && clientInfoFilePath && Array.isArray(clientInfos)) {
    try {
      writeJsonAtomicSync(clientInfoFilePath, clientInfos)
      clientInfosDirty = false
    } catch (err) {
      console.error('Failed to flush client info:', err)
    }
  }
}

export const getServerId = (): string => {
  return serverInfo.serverId
}

export const getServerName = (): string => {
  return global.anylisten.config.serverName
}
export const getTokenSecret = (): string => {
  return serverInfo.tokenSecret
}
export const getVersion = () => {
  return serverInfo.version
}
export const setVersion = (version: number) => {
  serverInfo.version = version
  scheduleSaveServerInfo()
}

export const getLoginPassword = () => {
  return global.anylisten.config.password
}

type ClientInfo = Koda.LoginDevice
let clientInfos: ClientInfo[]
const saveClientInfoThrottle = throttle(() => {
  if (!clientInfoFilePath || !Array.isArray(clientInfos)) return
  clientInfosDirty = false
  void writeJsonAtomic(clientInfoFilePath, clientInfos).catch((err) => {
    clientInfosDirty = true
    console.error(err)
  })
})
const scheduleSaveClientInfo = () => {
  clientInfosDirty = true
  saveClientInfoThrottle()
}
export const createClientInfo = (ctx: Koda.RequestContext, accountId?: string): ClientInfo => {
  const clientId = randomUUID()
  return {
    clientId,
    accountId: accountId ?? clientId,
    timestamp: Date.now(),
    lastActive: Date.now(),
    userAgent: ctx.headers['user-agent'] ?? '',
    ip: ctx.userIp,
  }
}
export const saveClientInfo = (info: ClientInfo) => {
  clientInfos.push(info)
  if (clientInfos.length > MAX_CLIENT_INFOS) {
    // Evict least-recently-active devices to keep clientInfo.json bounded.
    const excess = clientInfos.length - MAX_CLIENT_INFOS
    const sorted = [...clientInfos].sort((a, b) => (a.lastActive ?? 0) - (b.lastActive ?? 0))
    const toRemove = new Set(sorted.slice(0, excess).map((item) => item.clientId))
    clientInfos = clientInfos.filter((item) => !toRemove.has(item.clientId))
  }
  scheduleSaveClientInfo()
}
export const updateLastActive = (id: string, ip: string, userAgent: string) => {
  const target = clientInfos.find((info) => info.clientId == id)
  if (!target) return
  target.lastActive = Date.now()
  target.ip = ip
  target.userAgent = userAgent
  scheduleSaveClientInfo()
}

export const getClientInfos = () => {
  return clientInfos
}
export const removeClientInfo = (id: string) => {
  const idx = clientInfos.findIndex((info) => info.clientId == id)
  if (idx != -1) {
    clientInfos.splice(idx, 1)
    scheduleSaveClientInfo()
  }
}
export const checkClientInfo = (id: string) => {
  return clientInfos.some((info) => info.clientId == id)
}
