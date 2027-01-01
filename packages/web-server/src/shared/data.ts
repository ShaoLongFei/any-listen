import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { throttle } from '@koda/common/utils'
import { toSha512 } from '@koda/nodejs'

import { writeJsonAtomic, writeJsonAtomicSync } from './atomicJson'
import { File } from './constants'
import { startupLog } from './log4js'

export { writeJsonAtomic, writeJsonAtomicSync }

export const MAX_CLIENT_INFOS = 500

interface ServerInfo {
  serverId: string
  tokenSecret: string
  version: number
}

export interface AuthSessionsDbBridge {
  authSessionSave: (info: Koda.LoginDevice, maxSessions?: number) => Promise<void>
  authSessionTouch: (clientId: string, ip: string, userAgent: string, lastActiveAt?: number) => Promise<boolean>
  authSessionList: () => Promise<Koda.LoginDevice[]>
  authSessionDelete: (clientId: string) => Promise<boolean>
}

let serverInfoFilePath: string
let serverInfo: ServerInfo
let serverInfoDirty = false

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

type ClientInfo = Koda.LoginDevice
const clientInfoMap = new Map<string, ClientInfo>()
let authSessionsDb: AuthSessionsDbBridge | null = null

export const initServerData = () => {
  serverInfoFilePath = path.join(global.anylisten.dataPath, File.serverInfoJSON)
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
  } else {
    initServerInfo()
  }
}

/**
 * Binds `auth_sessions` in `app.db` (replaces `clientInfo.json` full-array rewrite on every active request).
 */
export const bindAuthSessionsDb = async (dbBridge: AuthSessionsDbBridge): Promise<void> => {
  authSessionsDb = dbBridge
  try {
    const persisted = await dbBridge.authSessionList()
    for (const item of persisted) {
      if (!clientInfoMap.has(item.clientId)) {
        clientInfoMap.set(item.clientId, item)
      }
    }
    // Persist any sessions created during startup before DB bound
    for (const item of clientInfoMap.values()) {
      await dbBridge.authSessionSave(item, MAX_CLIENT_INFOS)
    }
  } catch (err) {
    startupLog.error('Failed to hydrate auth_sessions from app.db:', err)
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
  clientInfoMap.set(info.clientId, info)
  if (clientInfoMap.size > MAX_CLIENT_INFOS) {
    const sorted = [...clientInfoMap.values()].sort((a, b) => (a.lastActive ?? 0) - (b.lastActive ?? 0))
    const excess = clientInfoMap.size - MAX_CLIENT_INFOS
    for (let i = 0; i < excess; i++) {
      clientInfoMap.delete(sorted[i].clientId)
    }
  }
  if (authSessionsDb) {
    void authSessionsDb.authSessionSave(info, MAX_CLIENT_INFOS).catch((err) => {
      console.error('[auth_sessions] save failed:', err)
    })
  }
}

export const updateLastActive = (id: string, ip: string, userAgent: string) => {
  const target = clientInfoMap.get(id)
  if (!target) return
  const now = Date.now()
  target.lastActive = now
  target.ip = ip
  target.userAgent = userAgent
  if (authSessionsDb) {
    void authSessionsDb.authSessionTouch(id, ip, userAgent, now).catch((err) => {
      console.error('[auth_sessions] touch failed:', err)
    })
  }
}

export const getClientInfos = (): ClientInfo[] => {
  return [...clientInfoMap.values()]
}

export const removeClientInfo = (id: string) => {
  if (clientInfoMap.delete(id) && authSessionsDb) {
    void authSessionsDb.authSessionDelete(id).catch((err) => {
      console.error('[auth_sessions] delete failed:', err)
    })
  }
}

export const checkClientInfo = (id: string): boolean => {
  return clientInfoMap.has(id)
}
