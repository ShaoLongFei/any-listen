import {
  buildCacheKey,
  createClientResourceCache,
  type ClientResourceCacheOptions,
} from '../../../../shared/cache/clientResourceCache'

export const MUSIC_SEARCH_MAX_ENTRIES = 30
export const MUSIC_SEARCH_TTL_MS = 30 * 60_000

export interface MusicSearchRequest {
  readonly extensionId: string
  readonly source: string
  readonly name: string
  readonly artist: string
  readonly page: number
  readonly limit: number
}

export const buildMusicSearchCacheKey = (
  extId: string,
  source: string,
  name: string,
  artist: string,
  page: number,
  limit: number
): string => buildCacheKey([extId, source, name, artist, page, limit])

export const buildMusicSearchTotalsKey = (
  extId: string,
  source: string,
  name: string,
  artist: string,
  limit: number
): string => buildCacheKey([extId, source, name, artist, limit])

export const createMusicSearchCacheController = <TResult extends { readonly total: number; readonly list: unknown[]; readonly limit: number; readonly page: number }>(
  fetcher: (params: MusicSearchRequest) => Promise<TResult>,
  options?: ClientResourceCacheOptions
) => {
  const pageCache = createClientResourceCache<TResult>(
    {
      name: 'resource:search:music',
      maxEntries: MUSIC_SEARCH_MAX_ENTRIES,
      ttlMs: MUSIC_SEARCH_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    options
  )

  const totalsCache = createClientResourceCache<number>(
    {
      name: 'resource:search:music:totals',
      maxEntries: MUSIC_SEARCH_MAX_ENTRIES,
      ttlMs: MUSIC_SEARCH_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    options
  )

  const resetListInfo = (extId: string, source: string): void => {
    pageCache.deleteByKeyPrefix([extId, source])
    totalsCache.deleteByKeyPrefix([extId, source])
  }

  const resetAllListInfo = (): void => {
    pageCache.clear()
    totalsCache.clear()
  }

  const search = (
    extensionId: string,
    source: string,
    name: string,
    artist: string,
    page: number,
    limit: number,
    emptyFactory: (page: number, limit: number) => TResult
  ): { promise: Promise<TResult>; total: number } => {
    if (!name.trim().length) {
      return {
        promise: Promise.resolve(emptyFactory(page, limit)),
        total: 0,
      }
    }

    const requestKey = buildMusicSearchCacheKey(extensionId, source, name, artist, page, limit)
    const totalsKey = buildMusicSearchTotalsKey(extensionId, source, name, artist, limit)

    const cached = pageCache.get(requestKey)
    if (cached) {
      return {
        promise: Promise.resolve(cached),
        total: cached.total,
      }
    }

    const knownTotal = totalsCache.peek(totalsKey) ?? 0
    const promise = pageCache.getOrFetch(requestKey, async () => {
      const result = await fetcher({
        extensionId,
        source,
        name,
        artist,
        limit,
        page,
      })
      totalsCache.set(totalsKey, result.total)
      return result
    })

    return {
      promise,
      total: knownTotal,
    }
  }

  const dispose = (): void => {
    pageCache.dispose()
    totalsCache.dispose()
  }

  return {
    pageCache,
    totalsCache,
    search,
    resetListInfo,
    resetAllListInfo,
    dispose,
  }
}
