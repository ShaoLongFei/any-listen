import {
  buildCacheKey,
  createClientResourceCache,
  type ClientResourceCacheOptions,
} from '../../../shared/cache/clientResourceCache'

export const TIP_CACHE_MAX_ENTRIES = 50
export const TIP_CACHE_TTL_MS = 5 * 60_000

export interface TipSearchRequest {
  readonly extensionId: string
  readonly source: string
  readonly keyword: string
}

export const buildTipCacheKey = (extId: string, source: string, keyword: string): string =>
  buildCacheKey([extId, source, keyword])

export const createTipSearchCacheController = (
  fetcher: (params: TipSearchRequest) => Promise<string[]>,
  options?: ClientResourceCacheOptions
) => {
  const cache = createClientResourceCache<string[]>(
    {
      name: 'resource:search:tip',
      maxEntries: TIP_CACHE_MAX_ENTRIES,
      ttlMs: TIP_CACHE_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    options
  )

  const reset = (extId: string, source: string, keyword: string): void => {
    cache.delete(buildTipCacheKey(extId, source, keyword))
  }

  const resetAll = (): void => {
    cache.clear()
  }

  const getData = (extensionId: string, source: string, keyword: string): Promise<string[]> => {
    return cache.getOrFetch(buildTipCacheKey(extensionId, source, keyword), () =>
      fetcher({ extensionId, source, keyword })
    )
  }

  const dispose = (): void => {
    cache.dispose()
  }

  return {
    cache,
    reset,
    resetAll,
    getData,
    dispose,
  }
}
