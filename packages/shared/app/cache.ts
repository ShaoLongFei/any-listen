import { trackCacheStore } from './modules/cache/trackCacheStore'
import {
  clearCache as clearProxyCache,
  getCacheSize as getProxyCacheSize,
  getResourceCacheDetail as getProxyCacheDetail,
} from './modules/proxyServer/shared'
import { clearPreparedAudio } from './modules/resources/prepareHost'
import { workers } from './modules/worker'

let dbHooksWired = false
const ensureDbHooks = () => {
  if (dbHooksWired) return
  dbHooksWired = true
  trackCacheStore.configure({
    hooks: {
      removeRawLyrics: async (ids) => {
        if (!ids.length) return
        await workers.dbService.rawLyricRemove(ids)
      },
      removeMusicUrls: async (ids) => {
        if (!ids.length) return
        await workers.dbService.musicUrlRemove(ids)
      },
      clearRawLyrics: async () => {
        await workers.dbService.rawLyricClear()
      },
      clearMusicUrls: async () => {
        await workers.dbService.musicUrlClear()
      },
      getDbCounts: async () => {
        const [lyricCount, urlCount] = await Promise.all([
          workers.dbService.rawLyricCount().catch(() => 0),
          workers.dbService.musicUrlCount().catch(() => 0),
        ])
        return { lyricCount, urlCount }
      },
    },
  })
}

export const getCacheSize = async () => {
  return getProxyCacheSize()
}

export const getResourceCacheDetail = async () => {
  ensureDbHooks()
  const base = await getProxyCacheDetail()
  return trackCacheStore.buildUnifiedDetail(base)
}

export const deleteResourceCacheItem = async (key: string) => {
  ensureDbHooks()
  const deleted = await trackCacheStore.deleteByKey(key)
  if (deleted) clearPreparedAudio()
  return deleted
}

export const clearCache = async () => {
  ensureDbHooks()
  await clearProxyCache()
  await trackCacheStore.clearAll()
  clearPreparedAudio()
}

export { trackCacheStore } from './modules/cache/trackCacheStore'
