import dns from 'node:dns'
import http from 'node:http'
import { pipeline } from 'node:stream/promises'

import { logs } from '@koda/app/modules/logs'
import { initProxyServer as initProxyServerState, proxyDownloadAsset, proxyRequest } from '@koda/app/modules/proxyServer'
import { DOWNLOAD_ASSET_PATH, PROXY_SERVER_PATH } from '@koda/common/constants'

import { appState } from '@/app'
import { workers } from '@/worker'

let DEFAULT_PORT = 19500
const PROXY_PATH_PREFIX = `${PROXY_SERVER_PATH}/`
const DOWNLOAD_ASSET_PATH_PREFIX = `${DOWNLOAD_ASSET_PATH}/`

const sendProxyResult = async (
  res: http.ServerResponse,
  result: NonNullable<Awaited<ReturnType<typeof proxyRequest>>>
) => {
  for (const [key, value] of Object.entries(result.headers)) {
    if (!value) continue
    try {
      res.setHeader(key, value)
    } catch (e) {
      logs.ProxyService.logcat.warn(`invalid header: ${key}`, value, e)
    }
  }
  res.statusCode = result.statusCode
  if (result.body) {
    // A failed growing-cache reader must close this response, not crash the main process.
    await pipeline(result.body, res).catch(() => res.destroy())
  } else {
    res.end()
  }
}

const createProxyServer = async () => {
  const server = http.createServer(async (req, res) => {
    try {
      if (!req.url) {
        res.writeHead(400, { 'Content-Type': 'text/plain' })
        res.end('Bad Request\n')
        return
      }
      const path = req.url.split('?')[0]
      if (path.startsWith(DOWNLOAD_ASSET_PATH_PREFIX)) {
        const segments = path.slice(DOWNLOAD_ASSET_PATH_PREFIX.length).split('/')
        if (segments.length !== 2 || !segments[0] || !segments[1]) {
          res.writeHead(404, { 'Content-Type': 'text/plain' })
          res.end('Not Found\n')
          return
        }
        const result = await proxyDownloadAsset(segments[0], segments[1], req.headers)
        if (result) {
          await sendProxyResult(res, result)
          return
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('Not Found\n')
        return
      }
      if (path.startsWith(PROXY_PATH_PREFIX)) {
        const name = decodeURIComponent(path.replace(PROXY_PATH_PREFIX, ''))
        const result = await proxyRequest(name, req.headers)
        if (result) {
          await sendProxyResult(res, result)
          return
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('Not Found\n')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('Koda Proxy Server\n')
    } catch (err) {
      logs.ProxyService.logcat.error(`proxyRequest error, path: ${req.url}, headers: ${JSON.stringify(req.headers)}`, err)
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('Internal Server Error\n')
    }
  })
  return new Promise<string>((resolve, reject) => {
    server.on('listening', () => {
      const address = server.address()
      if (address && typeof address === 'object') {
        const host = address.family == 'IPv6' ? `[${address.address}]` : address.address
        resolve(`http://${host}:${address.port}`)
      } else {
        reject(new Error('Failed to get server address'))
      }
    })
    server.on('error', (err) => {
      reject(err)
    })
    server.listen(DEFAULT_PORT, 'localhost')
  })
}

const handleCreateProxyServer = async (retry = 0): Promise<string> => {
  return createProxyServer().catch(async (err) => {
    console.error(`Failed to start proxy server on ${DEFAULT_PORT} port`, err)
    DEFAULT_PORT++
    retry++
    if (retry > 10) {
      logs.ProxyService.logcat.error(`Failed to start proxy server after 10 retries`, err)
      throw new Error('Failed to start proxy server after 10 retries')
    }
    return handleCreateProxyServer(retry)
  })
}

export const initProxyServer = async () => {
  // Set the default DNS result order to prioritize IPv4 addresses before starting the proxy server
  // https://nodejs.org/docs/latest/api/dns.html#dnssetdefaultresultorderorder
  // https://github.com/any-listen/any-listen/issues/290
  const defaultResultOrder = dns.getDefaultResultOrder()
  dns.setDefaultResultOrder('ipv4first')
  const proxyHost = await handleCreateProxyServer().finally(() => {
    // Restore the default DNS result order after attempting to start the proxy server
    dns.setDefaultResultOrder(defaultResultOrder)
  })
  console.log('Proxy server running at', proxyHost)
  await initProxyServerState(proxyHost, PROXY_SERVER_PATH, appState.cacheDataPath, {
    audioCacheDb: {
      list: () => workers.dbService.cacheAudioList(),
      upsert: (entry) => workers.dbService.cacheAudioUpsert(entry),
      touch: (key, ts) => workers.dbService.cacheAudioTouch(key, ts),
      delete: (key) => workers.dbService.cacheAudioDelete(key),
      deleteMany: (keys) => workers.dbService.cacheAudioDeleteMany(keys),
      clear: () => workers.dbService.cacheAudioClear(),
    },
    trackCacheDb: {
      loadAllMeta: () => workers.dbService.cacheTrackLoadAllMeta(),
      loadAllComments: () => workers.dbService.cacheTrackLoadAllComments(),
      upsertMeta: (row) => workers.dbService.cacheTrackUpsertMeta(row),
      touchMeta: (key, ts) => workers.dbService.cacheTrackTouchMeta(key, ts),
      upsertComments: (row) => workers.dbService.cacheTrackUpsertComments(row),
      deleteTracks: (keys) => workers.dbService.cacheTrackDelete(keys),
      pruneExpired: (cutoff) => workers.dbService.cacheTrackPruneExpired(cutoff),
      clear: () => workers.dbService.cacheTrackClear(),
    },
  })
}
