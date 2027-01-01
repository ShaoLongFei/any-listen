import fs from 'node:fs/promises'

import { buildVirtualPublicPath } from '@koda/common/tools'
import { checkAndCreateDir, checkFile, extname, joinPath, randomBytes, toMD5, toSha256 } from '@koda/nodejs'
import { verifyResource, type Options } from '@koda/nodejs/request'

import { trackCacheStore, type TrackCacheDbBackend } from '../cache/trackCacheStore'
import { SharedDownloadCache, type AudioCacheDbAdapter } from './cache'
import { checkAllowedExt, clearTempFiles } from './shared'
import { proxyServerState } from './state'

export interface InitProxyServerOptions {
  audioCacheDb?: AudioCacheDbAdapter
  trackCacheDb?: TrackCacheDbBackend
}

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
  await verifyResource(url, { ...reqOptions, ssrfGuard: true })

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

export const initProxyServer = async (
  proxyHost: string,
  proxyBaseUrl: string,
  cacheDir: string,
  options: InitProxyServerOptions = {}
) => {
  proxyServerState.proxyHost = proxyHost
  proxyServerState.proxyBaseUrl = proxyBaseUrl
  proxyServerState.cacheDir = `${cacheDir}/proxy`
  await checkAndCreateDir(proxyServerState.cacheDir)
  await checkAndCreateDir(`${proxyServerState.cacheDir}/shared`)

  proxyServerState.sharedCache = new SharedDownloadCache({
    dir: `${proxyServerState.cacheDir}/shared`,
    db: options.audioCacheDb,
    onEvicted: (entries) => {
      void trackCacheStore.onAudioEvicted(entries)
    },
  })
  await proxyServerState.sharedCache.recover()

  trackCacheStore.configure({
    dbBackend: options.trackCacheDb,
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

export { proxyDownloadAsset, proxyRequest } from './proxy'
export { SharedDownloadCache } from './cache'
export type { AudioCacheDbAdapter, CacheOptions, CacheStatus, SharedCacheEntry } from './cache'
export { proxyServerState } from './state'
