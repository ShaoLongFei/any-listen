import { getProxyUrlKey } from '@koda/app/modules/proxyServer'

import { getCurrentAccountId } from '@/app/shared/accountContext'
import {
  checkClientInfo,
  createClientInfo,
  getServerId,
  getServerName,
  getTokenSecret,
  saveClientInfo,
  updateLastActive,
} from '@/shared/data'

import {
  createAuthHandlers,
  extractBearerToken,
  extractWsProtocolToken,
  hasDisallowedQueryToken,
  selectWsSubprotocol,
  type AuthSessionErrorResponse,
  type AuthSessionRequestBody,
  type AuthSessionSuccessResponse,
} from './authCore'
import store from './cache'
import { getIP } from './tools'

const handlers = createAuthHandlers({
  failureStore: store,
  getTokenSecret,
  getServerId,
  getServerName,
  checkClientInfo,
  createClientInfo,
  saveClientInfo,
  updateLastActive,
  getRequestIp: getIP,
  getProxyUrlKey,
  isProd: Boolean(import.meta.env?.PROD),
})

export const authSession = handlers.authSession
export const authConnect = handlers.authConnect

export {
  extractBearerToken,
  extractWsProtocolToken,
  getCurrentAccountId,
  hasDisallowedQueryToken,
  selectWsSubprotocol,
  type AuthSessionErrorResponse,
  type AuthSessionRequestBody,
  type AuthSessionSuccessResponse,
}
