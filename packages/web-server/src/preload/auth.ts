import { IPC_CODE } from '@koda/common/constants'

import { getAuthKey, getDeviceId, removeAuthKey, resetDeviceId, setAuthKey } from './data'
import { buildIPCUrlPath, buildUrlPath, log, request } from './utils'
import type { KeyInfo, UrlInfo } from './ws'

interface AuthSessionPayload {
  ok: boolean
  token?: string
  serverId?: string
  serverName?: string
  error?: string
}

const parseAuthJson = (text: string): AuthSessionPayload | null => {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? (parsed as AuthSessionPayload) : null
  } catch {
    return null
  }
}

export const initProxyUrlToken = async (urlInfo: UrlInfo, keyInfo: KeyInfo) => {
  await request(buildUrlPath(urlInfo, '/proxyUrlToken'), {
    headers: { Authorization: `Bearer ${keyInfo.token}` },
  })
}

const getServerId = async (urlInfo: UrlInfo) =>
  request(buildIPCUrlPath(urlInfo, '/id'))
    .then(({ text }) => {
      if (!text.startsWith(IPC_CODE.idPrefix)) return ''
      return text.replace(IPC_CODE.idPrefix, '')
    })
    .catch((err: Error) => {
      log.error('[auth] getServerId', err.message)
      console.log(err)
      throw err
    })

const deviceAuth = async (urlInfo: UrlInfo, serverId: string, forceNewDevice = false) => {
  const deviceId = forceNewDevice ? await resetDeviceId(serverId) : await getDeviceId(serverId)
  return request(buildUrlPath(urlInfo, '/auth/session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'pair', deviceId }),
  }).then(async ({ text, code }) => {
    const payload = parseAuthJson(text)
    if (code === 403 || payload?.error === IPC_CODE.msgBlockedIp) {
      throw new Error(IPC_CODE.msgBlockedIp)
    }
    if (code !== 200 || !payload?.ok || typeof payload.token !== 'string' || !payload.token) {
      throw new Error(IPC_CODE.authFailed)
    }
    const keyInfo: KeyInfo = {
      serverId: payload.serverId || serverId,
      serverName: payload.serverName ?? '',
      token: payload.token,
    }
    await setAuthKey(serverId, keyInfo)
    return keyInfo
  })
}

const keyAuth = async (urlInfo: UrlInfo, keyInfo: KeyInfo) => {
  return request(buildUrlPath(urlInfo, '/auth/session'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${keyInfo.token}`,
    },
    body: JSON.stringify({ mode: 'verify' }),
  }).then(async ({ text, code }) => {
    const payload = parseAuthJson(text)
    if (code === 403 || payload?.error === IPC_CODE.msgBlockedIp) {
      throw new Error(IPC_CODE.msgBlockedIp)
    }
    if (code !== 200 || !payload?.ok) {
      throw new Error(IPC_CODE.authFailed)
    }
    keyInfo.serverName = payload.serverName ?? ''
    await setAuthKey(keyInfo.serverId, keyInfo)
  })
}

const auth = async (urlInfo: UrlInfo, serverId: string, authCode?: string) => {
  if (authCode === IPC_CODE.newDeviceAuth) {
    await removeAuthKey(serverId)
    return deviceAuth(urlInfo, serverId, true)
  }
  const keyInfo = await getAuthKey(serverId)
  if (keyInfo) {
    try {
      await keyAuth(urlInfo, keyInfo)
      return keyInfo
    } catch {
      await removeAuthKey(serverId)
    }
  }
  return deviceAuth(urlInfo, serverId, false)
}

export default async (urlInfo: UrlInfo, authCode?: string) => {
  console.log('connect: ', urlInfo.href)
  const serverId = await getServerId(urlInfo)
  if (!serverId) throw new Error(IPC_CODE.getServiceIdFailed)
  return auth(urlInfo, serverId, authCode)
}
