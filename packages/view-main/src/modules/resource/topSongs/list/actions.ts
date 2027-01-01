import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { topSongs } from '@/shared/ipc/resource'

const TOP_SONGS_MAX_ENTRIES = 30
const TOP_SONGS_TTL_MS = 60 * 60_000

const topSongsCache = createClientResourceCache<Koda.Resource.TopSongsItem[]>({
  name: 'resource:topSongs:list',
  maxEntries: TOP_SONGS_MAX_ENTRIES,
  ttlMs: TOP_SONGS_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildTopSongsKey = (extId: string, source: string): string => buildCacheKey([extId, source])

export const resetTopSongs = (extId: string, source: string): void => {
  topSongsCache.delete(buildTopSongsKey(extId, source))
}

export const resetAllTopSongs = (): void => {
  topSongsCache.clear()
}

export const getData = (extensionId: string, source: string): Promise<Koda.Resource.TopSongsItem[]> => {
  return topSongsCache.getOrFetch(buildTopSongsKey(extensionId, source), () =>
    topSongs({ extensionId, source })
  )
}
