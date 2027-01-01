import {
  buildCacheKey,
  createClientResourceCache,
  type ClientResourceCacheOptions,
} from '../../shared/cache/clientResourceCache'

export const DETAIL_CACHE_MAX_ENTRIES = 30
export const DETAIL_CACHE_TTL_MS = 30 * 60_000
export const PREVIEW_CACHE_MAX_ENTRIES = 30
export const PREVIEW_CACHE_TTL_MS = 15 * 60_000

export interface DetailMeta<TInfo> {
  readonly total: number
  readonly info: TInfo | null
}

export interface DetailPageResult<TItem, TInfo> {
  readonly list: TItem[]
  readonly total: number
  readonly info: TInfo
  readonly limit: number
  readonly page: number
}

export interface DetailCacheControllerConfig<TItem, TInfo, TResult extends DetailPageResult<TItem, TInfo>> {
  readonly namespace: string
  readonly defaultFullPageLimit: number
  readonly defaultPreviewLimit: number
  readonly fetchDetail: (params: {
    readonly extensionId: string
    readonly source: string
    readonly id: string
    readonly date: string
    readonly page: number
    readonly limit: number
  }) => Promise<TResult>
  readonly createEmptyResult: (page: number, limit: number) => TResult
  readonly cacheOptions?: ClientResourceCacheOptions
}

export const createDetailCacheController = <
  TItem,
  TInfo,
  TResult extends DetailPageResult<TItem, TInfo>,
>(
  config: DetailCacheControllerConfig<TItem, TInfo, TResult>
) => {
  const detailPageCache = createClientResourceCache<TResult>(
    {
      name: `${config.namespace}:detail`,
      maxEntries: DETAIL_CACHE_MAX_ENTRIES,
      ttlMs: DETAIL_CACHE_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    config.cacheOptions
  )

  const detailMetaCache = createClientResourceCache<DetailMeta<TInfo>>(
    {
      name: `${config.namespace}:detail:meta`,
      maxEntries: DETAIL_CACHE_MAX_ENTRIES,
      ttlMs: DETAIL_CACHE_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    config.cacheOptions
  )

  const previewCache = createClientResourceCache<TItem[]>(
    {
      name: `${config.namespace}:preview`,
      maxEntries: PREVIEW_CACHE_MAX_ENTRIES,
      ttlMs: PREVIEW_CACHE_TTL_MS,
      clearOnRelease: true,
      clearOnExtChange: true,
    },
    config.cacheOptions
  )

  const buildDetailKey = (
    extId: string,
    source: string,
    id: string,
    date: string,
    page: number,
    limit: number
  ): string => buildCacheKey([extId, source, id, date, page, limit])

  const buildMetaKey = (extId: string, source: string, id: string, date: string, limit: number): string =>
    buildCacheKey([extId, source, id, date, limit])

  const buildPreviewKey = (extId: string, source: string, id: string, limit: number): string =>
    buildCacheKey([extId, source, id, limit])

  const resetPreviewCache = (): void => {
    previewCache.clear()
  }

  const resetListInfo = (extId: string, source: string): void => {
    detailPageCache.deleteByKeyPrefix([extId, source])
    detailMetaCache.deleteByKeyPrefix([extId, source])
    previewCache.deleteByKeyPrefix([extId, source])
  }

  const resetAllListInfo = (): void => {
    detailPageCache.clear()
    detailMetaCache.clear()
    previewCache.clear()
  }

  const detail = (
    extensionId: string,
    source: string,
    id: string,
    date: string,
    page: number,
    limit: number
  ): {
    promise: Promise<TResult>
    total: number
    info: TInfo | null
  } => {
    if (!id.trim().length) {
      return {
        promise: Promise.resolve(config.createEmptyResult(page, limit)),
        total: 0,
        info: null,
      }
    }

    const requestKey = buildDetailKey(extensionId, source, id, date, page, limit)
    const metaKey = buildMetaKey(extensionId, source, id, date, limit)

    const cached = detailPageCache.get(requestKey)
    if (cached) {
      return {
        promise: Promise.resolve(cached),
        total: cached.total,
        info: cached.info,
      }
    }

    const knownMeta = detailMetaCache.peek(metaKey)
    const promise = detailPageCache.getOrFetch(requestKey, async () => {
      const result = await config.fetchDetail({
        extensionId,
        source,
        id,
        date,
        page,
        limit,
      })
      detailMetaCache.set(metaKey, {
        total: result.total,
        info: result.info,
      })
      return result
    })

    return {
      promise,
      total: knownMeta?.total ?? 0,
      info: knownMeta?.info ?? null,
    }
  }

  const preview = (
    extensionId: string,
    source: string,
    id: string,
    limit = config.defaultPreviewLimit
  ): Promise<TItem[]> => {
    if (!id.trim()) return Promise.resolve([])
    const requestedLimit = Math.max(1, Math.floor(limit))

    // Opportunistically reuse an already-cached full detail page without polluting detailPageCache.
    if (requestedLimit <= config.defaultFullPageLimit) {
      const cachedFullDetail = detailPageCache.peek(
        buildDetailKey(extensionId, source, id, '', 1, config.defaultFullPageLimit)
      )
      if (cachedFullDetail) {
        return Promise.resolve(cachedFullDetail.list.slice(0, requestedLimit))
      }
    }

    const previewKey = buildPreviewKey(extensionId, source, id, requestedLimit)
    return previewCache.getOrFetch(previewKey, async () => {
      const res = await config.fetchDetail({
        extensionId,
        source,
        id,
        date: '',
        page: 1,
        limit: requestedLimit,
      })
      return res.list.slice(0, requestedLimit)
    })
  }

  const dispose = (): void => {
    detailPageCache.dispose()
    detailMetaCache.dispose()
    previewCache.dispose()
  }

  return {
    detailPageCache,
    detailMetaCache,
    previewCache,
    detail,
    preview,
    resetPreviewCache,
    resetListInfo,
    resetAllListInfo,
    dispose,
  }
}
