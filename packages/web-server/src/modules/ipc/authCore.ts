import { randomUUID } from 'node:crypto'
import type http from 'node:http'

import {
  IPC_CODE,
  PROXY_URL_KEY_COOKIE_NAME,
  WS_AUTH_PROTOCOL_PREFIX,
  WS_IPC_PROTOCOL,
} from '@koda/common/constants'

import { sanitizeAccountId } from '../../app/shared/accountContext'
import { selectAuthPath } from './pairingPolicy'
import { createToken, verifyToken } from './tools'
import type { KeyInfo } from './websocket'

const MAX_AUTH_BODY_BYTES = 8 * 1024
const MAX_TOKEN_LENGTH = 4096

export interface AuthSessionRequestBody {
  mode?: 'pair' | 'verify'
  deviceId?: string
}

export interface AuthSessionSuccessResponse {
  ok: true
  serverId: string
  serverName: string
  clientId: string
  accountId: string
  token?: string
}

export interface AuthSessionErrorResponse {
  ok: false
  error: string
}

export interface AuthFailureStore {
  get<T>(key: string): T | null | undefined
  set(key: string, value: Record<string, unknown> | number | string | boolean): unknown
  has(key: string): boolean
  delete(key: string): boolean
}

export interface AuthDeps {
  failureStore: AuthFailureStore
  getTokenSecret: () => string
  getServerId: () => string
  getServerName: () => string
  checkClientInfo: (clientId: string) => boolean
  createClientInfo: (ctx: Koda.RequestContext, accountId: string) => Koda.LoginDevice
  saveClientInfo: (clientInfo: Koda.LoginDevice) => void
  updateLastActive: (clientId: string, ip: string, userAgent: string) => void
  getRequestIp: (req: http.IncomingMessage) => string | undefined
  getProxyUrlKey?: () => Promise<string>
  isProd?: boolean
}

export const selectWsSubprotocol = (protocols: Set<string>): string | false => {
  return protocols.has(WS_IPC_PROTOCOL) ? WS_IPC_PROTOCOL : false
}

export const extractBearerToken = (headers: http.IncomingHttpHeaders): string | null => {
  const authHeader = headers.authorization
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader
  if (typeof raw !== 'string') return null
  const match = raw.match(/^Bearer\s+(\S+)$/i)
  if (!match) return null
  const token = match[1]
  return token.length > 0 && token.length < MAX_TOKEN_LENGTH ? token : null
}

export const extractWsProtocolToken = (headers: http.IncomingHttpHeaders): string | null => {
  const protoHeader = headers['sec-websocket-protocol']
  const raw = Array.isArray(protoHeader) ? protoHeader.join(',') : protoHeader
  if (typeof raw !== 'string' || !raw.trim()) return null
  const protocols = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (!protocols.includes(WS_IPC_PROTOCOL)) return null
  for (const proto of protocols) {
    if (!proto.startsWith(WS_AUTH_PROTOCOL_PREFIX)) continue
    const token = proto.slice(WS_AUTH_PROTOCOL_PREFIX.length)
    if (token.length > 0 && token.length < MAX_TOKEN_LENGTH) {
      return token
    }
  }
  return null
}

export const hasDisallowedQueryToken = (rawUrl: string | undefined): boolean => {
  if (!rawUrl || !rawUrl.includes('?')) return false
  try {
    const parsed = new URL(rawUrl, 'http://localhost')
    return parsed.searchParams.has('m') || parsed.searchParams.has('token')
  } catch {
    return true
  }
}

export const readJsonBody = async (
  req: http.IncomingMessage
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }> => {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false

    const finish = (result: { ok: true; body: Record<string, unknown> } | { ok: false; error: string }) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      totalBytes += buf.byteLength
      if (totalBytes > MAX_AUTH_BODY_BYTES) {
        finish({ ok: false, error: 'Payload too large' })
        return
      }
      chunks.push(buf)
    })

    req.on('end', () => {
      if (settled) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        finish({ ok: true, body: {} })
        return
      }
      try {
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          finish({ ok: false, error: 'Invalid JSON body' })
          return
        }
        finish({ ok: true, body: parsed as Record<string, unknown> })
      } catch {
        finish({ ok: false, error: 'Malformed JSON body' })
      }
    })

    req.on('error', () => {
      finish({ ok: false, error: 'Failed to read request body' })
    })
  })
}

export const createAuthHandlers = (deps: AuthDeps) => {
  const getAvailableIP = (ip: string) => {
    return ip && (deps.failureStore.get<number>(ip) ?? 0) < 10 ? ip : null
  }

  const verifyByKey = async (token: string, ip: string, userAgent: string): Promise<KeyInfo | null> => {
    const result = await verifyToken(token, deps.getTokenSecret()).catch(() => null)
    if (result && sanitizeAccountId(result.accountId) && deps.checkClientInfo(result.clientId)) {
      deps.updateLastActive(result.clientId, ip, userAgent)
      return result
    }
    return null
  }

  const issueDeviceSession = async (ctx: Koda.RequestContext, rawDeviceId?: unknown) => {
    const accountId = sanitizeAccountId(rawDeviceId) ?? randomUUID()
    const keyInfo = deps.createClientInfo(ctx, accountId)
    const token = await createToken(
      {
        clientId: keyInfo.clientId,
        accountId,
        timestamp: keyInfo.timestamp,
      },
      deps.getTokenSecret()
    )
    deps.saveClientInfo(keyInfo)
    return { token, clientId: keyInfo.clientId, accountId }
  }

  const authSession = async (ctx: Koda.RequestContext, pwd: string) => {
    const ip = getAvailableIP(ctx.userIp)
    if (!ip) {
      ctx.status = 403
      ctx.body = { ok: false, error: IPC_CODE.msgBlockedIp } satisfies AuthSessionErrorResponse
      return
    }

    const parsedBody = await readJsonBody(ctx.req)
    if (!parsedBody.ok) {
      ctx.status = 400
      ctx.body = { ok: false, error: parsedBody.error } satisfies AuthSessionErrorResponse
      return
    }

    const body = parsedBody.body as AuthSessionRequestBody
    const bearerToken = extractBearerToken(ctx.req.headers)
    const rawDeviceId =
      typeof body.deviceId === 'string' && body.deviceId.length > 0 && body.deviceId.length < 256
        ? body.deviceId
        : undefined
    const wantsPairing = body.mode === 'pair' || (!bearerToken && rawDeviceId !== undefined)
    const authPath = selectAuthPath(pwd, wantsPairing)

    let response: AuthSessionSuccessResponse | null = null

    if (authPath === 'pairing' && wantsPairing) {
      const issued = await issueDeviceSession(ctx, rawDeviceId)
      response = {
        ok: true,
        token: issued.token,
        serverId: deps.getServerId(),
        serverName: deps.getServerName(),
        clientId: issued.clientId,
        accountId: issued.accountId,
      }
    } else if (bearerToken) {
      const verified = await verifyByKey(bearerToken, ip, ctx.headers['user-agent'] ?? '')
      if (verified) {
        response = {
          ok: true,
          serverId: deps.getServerId(),
          serverName: deps.getServerName(),
          clientId: verified.clientId,
          accountId: verified.accountId,
        }
      }
    }

    if (response) {
      if (deps.failureStore.has(ip)) deps.failureStore.delete(ip)
      if (deps.isProd && deps.getProxyUrlKey) {
        ctx.cookies.set(PROXY_URL_KEY_COOKIE_NAME, await deps.getProxyUrlKey(), {
          httpOnly: true,
          sameSite: 'strict',
          maxAge: 0,
        })
      }
      ctx.status = 200
      ctx.body = response
      return
    }

    const num = deps.failureStore.get<number>(ip) ?? 0
    deps.failureStore.set(ip, num + 1)
    ctx.status = 401
    ctx.body = { ok: false, error: IPC_CODE.msgAuthFailed } satisfies AuthSessionErrorResponse
  }

  const authConnect = async (req: http.IncomingMessage): Promise<KeyInfo> => {
    let ip: string | null | undefined = deps.getRequestIp(req)
    ip &&= getAvailableIP(ip)
    if (ip) {
      // Reject URL query tokens to prevent credential leakage into access logs/proxies.
      if (hasDisallowedQueryToken(req.url)) {
        const num = deps.failureStore.get<number>(ip) ?? 0
        deps.failureStore.set(ip, num + 1)
        throw new Error('query token auth is disallowed')
      }

      const token = extractBearerToken(req.headers) ?? extractWsProtocolToken(req.headers)
      if (token) {
        const keyInfo = await verifyByKey(token, ip, req.headers['user-agent'] ?? '')
        if (keyInfo) return keyInfo
      }

      const num = deps.failureStore.get<number>(ip) ?? 0
      deps.failureStore.set(ip, num + 1)
    }
    throw new Error('failed')
  }

  return {
    authSession,
    authConnect,
  }
}
