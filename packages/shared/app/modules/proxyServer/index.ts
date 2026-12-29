import fs from 'node:fs/promises'

import { buildVirtualPublicPath } from '@any-listen/common/tools'
import { checkAndCreateDir, checkFile, extname, joinPath, randomBytes, toMD5, toSha256 } from '@any-listen/nodejs'
import { verifyResource, type Options } from '@any-listen/nodejs/request'

// import { logs } from '../logs'
import { trackCacheStore } from '../cache/trackCacheStore'
import { checkAllowedExt, clearTempFiles } from './shared'
import { SharedDownloadCache } from './cache'
import { proxyServerState } from './state'

const checkUrl = (url: string) => {
  if (url.length > 2048) throw new Error('URL too long')
  const ext = extname(url)
  if (ext && !checkAllowedExt(ext)) throw new Error('Not allowed file type')
  return ext
}
export const generateName = (url: string) => {
  const ext = checkUrl(url)
  return (toSha256(`${url}.${Date.now()}`) + ext).toLowerCase()
}

export const generateStaticName = (url: string) => {
  const ext = checkUrl(url)
  return (toSha256(url) + ext).toLowerCase()
}

export const createProxy = async (url: string, reqOptions: Options = {}, enabledCache?: boolean) => {
  // logs.ProxyService.logcat.info('createProxy', url, reqOptions, enabledCache)
  await verifyResource(url, reqOptions)

  const name = generateName(url)
  proxyServerState.proxyMap.set(name, {
    requestOptions: reqOptions,
    url,
    enabledCache,
  })
  return buildVirtualPublicPath(proxyServerState.proxyBaseUrl, name)
}

export const checkProxyCache = async (url: string) => {
  const name = generateName(url)
  return checkFile(joinPath(proxyServerState.cacheDir, name))
}

export const writeProxyCache = async (fileName: string, data: Uint8Array) => {
  const name = generateStaticName(toMD5(data) + fileName)
  const filePath = joinPath(proxyServerState.cacheDir, name)
  await fs.writeFile(filePath, data)
  return buildVirtualPublicPath(proxyServerState.proxyBaseUrl, name)
}

export const initProxyServer = async (proxyHost: string, proxyBaseUrl: string, cacheDir: string) => {
  // server ||= http.createServer()
  proxyServerState.proxyHost = proxyHost
  proxyServerState.proxyBaseUrl = proxyBaseUrl
  proxyServerState.cacheDir = `${cacheDir}/proxy`
  await checkAndCreateDir(proxyServerState.cacheDir)
  await checkAndCreateDir(`${proxyServerState.cacheDir}/shared`)
  // Keep shared-download files isolated; legacy proxy cache paths remain unchanged.
  proxyServerState.sharedCache = new SharedDownloadCache({
    dir: `${proxyServerState.cacheDir}/shared`,
    indexPath: `${cacheDir}/shared-audio-index.json`,
    onEvicted: (entries) => {
      void trackCacheStore.onAudioEvicted(entries)
    },
  })
  await proxyServerState.sharedCache.recover()
  trackCacheStore.configure({
    indexPath: `${cacheDir}/track-bundles.json`,
    hooks: {
      deleteAudioEntry: (audioKey) => proxyServerState.sharedCache.deleteEntry(audioKey),
      pruneExpiredAudio: (ttlMs, now) => proxyServerState.sharedCache.pruneExpired(ttlMs, now),
      listAudioEntries: () => proxyServerState.sharedCache.listEntries(),
    },
  })
  await trackCacheStore.init()
  void clearTempFiles()
}

export const getProxyUrlKey = async () => {
  if (proxyServerState.proxyUrlKey) return proxyServerState.proxyUrlKey
  const key = toMD5(randomBytes(16))
  proxyServerState.proxyUrlKey = key
  return key
}

export { proxyDownloadAsset, proxyRequest, proxyRequestByUrl } from './proxy'
export { SharedDownloadCache } from './cache'
export type { CacheStatus, SharedCacheEntry, CacheOptions } from './cache'
export { proxyServerState } from './state'
