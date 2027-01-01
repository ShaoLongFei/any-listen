import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { songlistSearch } from '@/shared/ipc/resource'

const SONGLIST_SEARCH_MAX_ENTRIES = 30
const SONGLIST_SEARCH_TTL_MS = 30 * 60_000

const songlistSearchCache = createClientResourceCache<Koda.IPCResource.SonglistListResult>({
  name: 'resource:search:songlist',
  maxEntries: SONGLIST_SEARCH_MAX_ENTRIES,
  ttlMs: SONGLIST_SEARCH_TTL_MS,
  clearOnRelease: true,
  clearOnExtChange: true,
})

const songlistSearchTotalsCache = createClientResourceCache<number>({
  name: 'resource:search:songlist:totals',
  maxEntries: SONGLIST_SEARCH_MAX_ENTRIES,
  ttlMs: SONGLIST_SEARCH_TTL_MS,
  clearOnRelease: true,
  clearOnExtChange: true,
})

const buildRequestKey = (extId: string, source: string, keyword: string, page: number, limit: number): string =>
  buildCacheKey([extId, source, keyword, page, limit])

const buildTotalsKey = (extId: string, source: string, keyword: string, limit: number): string =>
  buildCacheKey([extId, source, keyword, limit])

export const resetListInfo = (extId: string, source: string): void => {
  songlistSearchCache.deleteByKeyPrefix([extId, source])
  songlistSearchTotalsCache.deleteByKeyPrefix([extId, source])
}

export const resetAllListInfo = (): void => {
  songlistSearchCache.clear()
  songlistSearchTotalsCache.clear()
}

export const search = (
  extensionId: string,
  source: string,
  keyword: string,
  page: number,
  limit: number
): {
  promise: Promise<Koda.IPCResource.SonglistListResult>
  total: number
} => {
  if (!keyword.trim().length) {
    return {
      promise: Promise.resolve({
        list: [],
        total: 0,
        limit,
        page,
      }),
      total: 0,
    }
  }

  const requestKey = buildRequestKey(extensionId, source, keyword, page, limit)
  const totalsKey = buildTotalsKey(extensionId, source, keyword, limit)

  const cached = songlistSearchCache.get(requestKey)
  if (cached) {
    return {
      promise: Promise.resolve(cached),
      total: cached.total,
    }
  }

  const knownTotal = songlistSearchTotalsCache.peek(totalsKey) ?? 0
  const promise = songlistSearchCache.getOrFetch(requestKey, async () => {
    const result = await songlistSearch({
      extensionId,
      source,
      keyword,
      limit,
      page,
    })
    songlistSearchTotalsCache.set(totalsKey, result.total)
    return result
  })

  return {
    promise,
    total: knownTotal,
  }
}
