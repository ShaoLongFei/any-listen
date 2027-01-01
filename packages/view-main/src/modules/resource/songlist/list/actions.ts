import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { songlist } from '@/shared/ipc/resource'

const SONGLIST_LIST_MAX_ENTRIES = 40
const SONGLIST_LIST_TTL_MS = 30 * 60_000

const songlistListCache = createClientResourceCache<Koda.IPCResource.SonglistListResult>({
  name: 'resource:songlist:list',
  maxEntries: SONGLIST_LIST_MAX_ENTRIES,
  ttlMs: SONGLIST_LIST_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const songlistListTotalsCache = createClientResourceCache<number>({
  name: 'resource:songlist:list:totals',
  maxEntries: SONGLIST_LIST_MAX_ENTRIES,
  ttlMs: SONGLIST_LIST_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildRequestKey = (
  extId: string,
  source: string,
  tag: string,
  sort: string,
  page: number,
  limit: number
): string => buildCacheKey([extId, source, tag, sort, page, limit])

const buildTotalsKey = (extId: string, source: string, tag: string, sort: string, limit: number): string =>
  buildCacheKey([extId, source, tag, sort, limit])

export const resetListInfo = (extId: string, source: string): void => {
  songlistListCache.deleteByKeyPrefix([extId, source])
  songlistListTotalsCache.deleteByKeyPrefix([extId, source])
}

export const resetAllListInfo = (): void => {
  songlistListCache.clear()
  songlistListTotalsCache.clear()
}

export const getData = (
  extensionId: string,
  source: string,
  tag: string,
  sort: string,
  page: number,
  limit: number
): {
  promise: Promise<Koda.IPCResource.SonglistListResult>
  total: number
} => {
  const requestKey = buildRequestKey(extensionId, source, tag, sort, page, limit)
  const totalsKey = buildTotalsKey(extensionId, source, tag, sort, limit)

  const cached = songlistListCache.get(requestKey)
  if (cached) {
    return {
      promise: Promise.resolve(cached),
      total: cached.total,
    }
  }

  const knownTotal = songlistListTotalsCache.peek(totalsKey) ?? 0
  const promise = songlistListCache.getOrFetch(requestKey, async () => {
    const result = await songlist({
      extensionId,
      source,
      tag,
      sort,
      limit,
      page,
    })
    songlistListTotalsCache.set(totalsKey, result.total)
    return result
  })

  return {
    promise,
    total: knownTotal,
  }
}
