import fs from 'node:fs/promises'

import { MEDIA_FILE_TYPES, PIC_FILE_TYPES } from '@any-listen/common/constants'
import { joinPath } from '@any-listen/nodejs'

import type { SharedCacheEntrySummary } from './cache'
import { proxyServerState } from './state'

const ALLOWED_EXT = [...MEDIA_FILE_TYPES, ...PIC_FILE_TYPES].map((i) => `.${i}`)
export const TEMP_FILE_EXT = '.tmp'

export const checkAllowedExt = (ext: string) => {
  return ALLOWED_EXT.includes(ext.toLowerCase())
}

const RANGE_REGEX = /bytes=(\d*)-(\d*)/
export const parseRange = (range?: string, total?: number) => {
  if (!range) return null
  const matches = RANGE_REGEX.exec(range)
  if (!matches) return null
  let start: number | undefined
  let end: number | undefined
  if (matches[1]) {
    start = parseInt(matches[1], 10)
    if (isNaN(start) || start < 0) start = undefined
  } else if (matches[2] && total != null) {
    // suffix range: bytes=-N means the last N bytes
    const suffix = parseInt(matches[2], 10)
    if (!isNaN(suffix) && suffix > 0) start = Math.max(0, total - suffix)
    return { start, end: undefined }
  }
  if (matches[2]) {
    end = parseInt(matches[2], 10)
    if (isNaN(end) || (start != null && end < start)) end = undefined
  }

  return { start, end }
}

const LEGACY_SCAN_TTL_MS = 30_000
let legacyCacheSnapshot: { size: number; count: number; dir: string; scannedAt: number } | null = null

const scanLegacyCache = async (force = false) => {
  const dir = proxyServerState.cacheDir
  if (!dir) return { size: 0, count: 0 }
  const now = Date.now()
  if (
    !force &&
    legacyCacheSnapshot &&
    legacyCacheSnapshot.dir === dir &&
    now - legacyCacheSnapshot.scannedAt < LEGACY_SCAN_TTL_MS
  ) {
    return { size: legacyCacheSnapshot.size, count: legacyCacheSnapshot.count }
  }
  let size = 0
  let count = 0
  const files = await fs.readdir(dir).catch(() => [] as string[])
  for (const file of files) {
    if (file === 'shared' || file.endsWith(TEMP_FILE_EXT)) continue
    const filePath = joinPath(dir, file)
    const stat = await fs.stat(filePath).catch(() => null)
    if (stat?.isFile()) {
      size += stat.size
      count++
    }
  }
  legacyCacheSnapshot = { size, count, dir, scannedAt: now }
  return { size, count }
}

export const getCacheSize = async () => {
  const legacy = await scanLegacyCache()
  const sharedSize = proxyServerState.sharedCache.getTotalSize()
  return legacy.size + sharedSize
}

export interface ResourceCacheDetail {
  totalSize: number
  quotaBytes: number
  audioSize: number
  audioCount: number
  legacySize: number
  legacyCount: number
  items: SharedCacheEntrySummary[]
}

export const getResourceCacheDetail = async (): Promise<ResourceCacheDetail> => {
  const legacy = await scanLegacyCache()
  const items = proxyServerState.sharedCache.listEntries()
  const audioSize = proxyServerState.sharedCache.getTotalSize()
  return {
    totalSize: legacy.size + audioSize,
    quotaBytes: proxyServerState.sharedCache.getQuotaBytes(),
    audioSize,
    audioCount: items.length,
    legacySize: legacy.size,
    legacyCount: legacy.count,
    items,
  }
}

export const deleteResourceCacheItem = async (key: string): Promise<boolean> => {
  return proxyServerState.sharedCache.deleteEntry(key)
}

export const clearCache = async () => {
  legacyCacheSnapshot = null
  const dir = proxyServerState.cacheDir
  if (dir) {
    const files = await fs.readdir(dir).catch(() => [] as string[])
    for (const file of files) {
      // The shared cache owns its directory, including live writers and readers.
      if (file === 'shared' || file.endsWith(TEMP_FILE_EXT)) continue
      const filePath = joinPath(dir, file)
      const stat = await fs.stat(filePath).catch(() => null)
      if (!stat) continue
      if (stat.isFile()) {
        await fs.unlink(filePath).catch(() => {})
      } else {
        await fs.rm(filePath, { recursive: true, force: true }).catch(() => {})
      }
    }
  }
  await proxyServerState.sharedCache.clear()
}

export const clearTempFiles = async () => {
  const files = await fs.readdir(proxyServerState.cacheDir).catch(() => [])
  for (const file of files) {
    if (!file.endsWith(TEMP_FILE_EXT)) continue
    await fs.unlink(joinPath(proxyServerState.cacheDir, file)).catch(() => {})
  }
}
