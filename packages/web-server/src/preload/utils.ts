import { API_PREFIX } from '@koda/common/constants'

import type { UrlInfo } from './ws'

export const request = async (url: string, { timeout = 10000, ...options }: RequestInit & { timeout?: number } = {}) => {
  const controller = new AbortController()
  let id: number | null = setTimeout(() => {
    id = null
    controller.abort()
  }, timeout)
  return fetch(url, {
    ...options,
    signal: controller.signal,
  })
    .then(async (response) => {
      const text = await response.text()
      return {
        text,
        headers: response.headers,
        code: response.status,
      }
    })
    .catch((err: Error) => {
      throw err
    })
    .finally(() => {
      if (id == null) return
      clearTimeout(id)
    })
}

export const parseUrl = (href: string): UrlInfo => {
  if (href.endsWith('/')) href = href.replace(/\/$/, '')
  const httpProtocol = href.startsWith('https:') ? 'https:' : 'http:'

  return {
    wsProtocol: httpProtocol == 'https:' ? 'wss:' : 'ws:',
    httpProtocol,
    hostPath: href.replace(`${httpProtocol}//`, ''),
    href,
  }
}

export const log = console

export const buildUrlPath = (urlInfo: UrlInfo, path: string, isWS = false) => {
  return `${isWS ? urlInfo.wsProtocol : urlInfo.httpProtocol}//${urlInfo.hostPath}${API_PREFIX}${path}`
}

export const buildIPCUrlPath = (urlInfo: UrlInfo, path: string, isWS = false) => {
  return buildUrlPath(urlInfo, `/ipc${path}`, isWS)
}
