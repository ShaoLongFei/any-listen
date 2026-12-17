import {
  clearCache as clearProxyCache,
  deleteResourceCacheItem as deleteProxyCacheItem,
  getCacheSize as getProxyCacheSize,
  getResourceCacheDetail as getProxyCacheDetail,
} from './modules/proxyServer/shared'
import { clearPreparedAudio } from './modules/resources/prepareHost'

export const getCacheSize = async () => {
  return getProxyCacheSize()
}

export const getResourceCacheDetail = async () => {
  return getProxyCacheDetail()
}

export const deleteResourceCacheItem = async (key: string) => {
  const deleted = await deleteProxyCacheItem(key)
  if (deleted) clearPreparedAudio()
  return deleted
}

export const clearCache = async () => {
  await clearProxyCache()
  clearPreparedAudio()
}
