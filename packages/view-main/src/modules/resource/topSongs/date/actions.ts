import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { topSongsDate } from '@/shared/ipc/resource'

const DATE_CACHE_MAX_ENTRIES = 50
const DATE_CACHE_TTL_MS = 60 * 60_000

const dateCache = createClientResourceCache<Koda.Resource.TagItem[]>({
  name: 'resource:topSongs:date',
  maxEntries: DATE_CACHE_MAX_ENTRIES,
  ttlMs: DATE_CACHE_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildDateKey = (extId: string, source: string, id: string): string => buildCacheKey([extId, source, id])

export const resetDate = (extId: string, source: string, id: string): void => {
  dateCache.delete(buildDateKey(extId, source, id))
}

export const resetAllDate = (): void => {
  dateCache.clear()
}

export const getData = (extensionId: string, source: string, id: string): Promise<Koda.Resource.TagItem[]> => {
  return dateCache.getOrFetch(buildDateKey(extensionId, source, id), () =>
    topSongsDate({ extensionId, source, id })
  )
}
