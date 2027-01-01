import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { hotSearch } from '@/shared/ipc/resource'

const HOT_SEARCH_MAX_ENTRIES = 30
const HOT_SEARCH_TTL_MS = 60 * 60_000

const hotSearchCache = createClientResourceCache<string[]>({
  name: 'resource:search:hot',
  maxEntries: HOT_SEARCH_MAX_ENTRIES,
  ttlMs: HOT_SEARCH_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildHotSearchKey = (extId: string, source: string): string => buildCacheKey([extId, source])

export const reset = (extId: string, source: string): void => {
  hotSearchCache.delete(buildHotSearchKey(extId, source))
}

export const resetAll = (): void => {
  hotSearchCache.clear()
}

export const getData = (extensionId: string, source: string): Promise<string[]> => {
  return hotSearchCache.getOrFetch(buildHotSearchKey(extensionId, source), () =>
    hotSearch({ extensionId, source })
  )
}
