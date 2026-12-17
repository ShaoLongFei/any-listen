import { randomUUID } from 'node:crypto'
import type http from 'node:http'
import querystring from 'node:querystring'

import { getProxyUrlKey } from '@any-listen/app/modules/proxyServer'
import { IPC_CODE, PROXY_URL_KEY_COOKIE_NAME } from '@any-listen/common/constants'

import { getCurrentAccountId, sanitizeAccountId } from '@/app/shared/accountContext'
import { checkClientInfo, createClientInfo, getServerName, getTokenSecret, saveClientInfo, updateLastActive } from '@/shared/data'

import store from './cache'
import { selectAuthPath } from './pairingPolicy'
import { createToken, getIP, verifyToken } from './tools'

const getAvailableIP = (ip: string) => {
  return ip && (store.get<number>(ip) ?? 0) < 10 ? ip : null
}

const verifyByKey = async (token: string, ip: string, userAgent: string) => {
  const result = await verifyToken(token, getTokenSecret()).catch(() => null)
  if (result && sanitizeAccountId(result.accountId) && checkClientInfo(result.clientId)) {
    updateLastActive(result.clientId, ip, userAgent)
    return result
  }
  return null
}

const issueDeviceSession = async (ctx: AnyListen.RequestContext, rawDeviceId?: unknown) => {
  const accountId = sanitizeAccountId(rawDeviceId) ?? randomUUID()
  const keyInfo = createClientInfo(ctx, accountId)
  const token = await createToken(
    {
      clientId: keyInfo.clientId,
      accountId,
      timestamp: keyInfo.timestamp,
    },
    getTokenSecret()
  )
  saveClientInfo(keyInfo)
  return token
}

export const authCode = async (ctx: AnyListen.RequestContext, pwd: string) => {
  let code = 401
  let msg: string = IPC_CODE.msgAuthFailed

  const ip = getAvailableIP(ctx.userIp)
  if (ip) {
    const key = ctx.headers.m
    const salt = ctx.headers.s
    const deviceId = ctx.headers.d
    const hasSalt = typeof salt === 'string' && salt.length > 0 && salt.length < 4096
    const hasDeviceId = typeof deviceId === 'string' && deviceId.length > 0 && deviceId.length < 256
    const authPath = selectAuthPath(pwd, hasSalt || hasDeviceId)
    let success = false
    if (authPath === 'pairing') {
      const token = await issueDeviceSession(ctx, deviceId)
      ctx.set('token', token)
      success = true
    } else if (typeof key == 'string' && key && key.length < 4096) {
      success = (await verifyByKey(key, ip, ctx.headers['user-agent'] ?? '')) != null
    }

    if (success) {
      msg = `${IPC_CODE.helloMsg}\n${encodeURIComponent(getServerName())}`
      code = 200
      if (import.meta.env.PROD) {
        ctx.cookies.set(PROXY_URL_KEY_COOKIE_NAME, await getProxyUrlKey(), {
          httpOnly: true,
          sameSite: 'strict',
          maxAge: 0,
        })
      }
    }

    if (code == 200) {
      if (store.has(ip)) store.delete(ip)
    } else {
      const num = store.get<number>(ip) ?? 0
      store.set(ip, num + 1)
    }
  } else {
    code = 403
    msg = IPC_CODE.msgBlockedIp
  }

  ctx.status = code
  ctx.body = msg
}

export const authConnect = async (req: http.IncomingMessage) => {
  let ip: string | null | undefined = getIP(req)
  ip &&= getAvailableIP(ip)
  if (ip) {
    const query = querystring.parse(req.url!.split('?')[1])
    // prefer the header so the token does not end up in access logs
    const token = typeof req.headers.m == 'string' && req.headers.m ? req.headers.m : query.m
    if (typeof token == 'string' && token && token.length < 4096) {
      const keyInfo = await verifyByKey(token, ip, req.headers['user-agent'] ?? '')
      if (keyInfo) return keyInfo
    }

    const num = store.get<number>(ip) ?? 0
    store.set(ip, num + 1)
  }
  throw new Error('failed')
}

export { getCurrentAccountId }
