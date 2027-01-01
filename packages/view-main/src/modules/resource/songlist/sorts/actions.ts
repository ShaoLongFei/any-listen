import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { songlistSorts } from '@/shared/ipc/resource'

const SORTS_CACHE_MAX_ENTRIES = 30
const SORTS_CACHE_TTL_MS = 60 * 60_000

const sortsCache = createClientResourceCache<Koda.Resource.TagItem[]>({
  name: 'resource:songlist:sorts',
  maxEntries: SORTS_CACHE_MAX_ENTRIES,
  ttlMs: SORTS_CACHE_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildSortsKey = (extId: string, source: string): string => buildCacheKey([extId, source])

export const resetSorts = (extId: string, source: string): void => {
  sortsCache.delete(buildSortsKey(extId, source))
}

export const resetAllSorts = (): void => {
  sortsCache.clear()
}

export const getData = (extensionId: string, source: string): Promise<Koda.Resource.TagItem[]> => {
  return sortsCache.getOrFetch(buildSortsKey(extensionId, source), () =>
    songlistSorts({ extensionId, source })
  )
}
