import { IPC_CODE } from '@any-listen/common/constants'

import { getAuthKey, getDeviceId, removeAuthKey, resetDeviceId, setAuthKey } from './data'
import { buildIPCUrlPath, buildUrlPath, log, request, toSha256 } from './utils'
import type { KeyInfo, UrlInfo } from './ws'

export const initProxyUrlToken = async (urlInfo: UrlInfo, keyInfo: KeyInfo) => {
  await request(buildUrlPath(urlInfo, '/proxyUrlToken'), {
    headers: { m: keyInfo.token },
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
  const str = Math.random().toString().substring(2)
  const key = await toSha256(deviceId + str)
  return request(buildIPCUrlPath(urlInfo, '/ah'), {
    method: 'post',
    headers: { m: key, s: str, d: deviceId },
  }).then(async ({ text, code, headers }) => {
    switch (text) {
      case IPC_CODE.msgBlockedIp:
        throw new Error(IPC_CODE.msgBlockedIp)
      case IPC_CODE.authFailed:
        throw new Error(IPC_CODE.authFailed)
      default:
        if (code != 200) throw new Error(IPC_CODE.authFailed)
    }
    const [msg, serverName] = text.split('\n')
    if (msg != IPC_CODE.helloMsg || !headers.has('token')) throw new Error(IPC_CODE.authFailed)
    const keyInfo = { serverId, serverName: decodeURIComponent(serverName), token: headers.get('token')! }
    await setAuthKey(serverId, keyInfo)
    return keyInfo
  })
}

const keyAuth = async (urlInfo: UrlInfo, keyInfo: KeyInfo) => {
  return request(buildIPCUrlPath(urlInfo, '/ah'), {
    method: 'post',
    headers: { m: keyInfo.token },
  }).then(async ({ text, code }) => {
    if (code != 200) throw new Error(IPC_CODE.authFailed)
    const [msg, serverName] = text.split('\n')
    if (msg != IPC_CODE.helloMsg) throw new Error(IPC_CODE.authFailed)
    keyInfo.serverName = decodeURIComponent(serverName)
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
