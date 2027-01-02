import { deduplicationList } from '@koda/common/tools'

import { createDetailCacheController } from '@/modules/resource/detailCacheCore'
import { topSongsDetail } from '@/shared/ipc/resource'

const DEFAULT_DETAIL_PAGE_LIMIT = 1000

const controller = createDetailCacheController<
  Koda.Music.MusicInfoOnline,
  Koda.Resource.TopSongsDetailInfo,
  Koda.IPCResource.TopSongsDetailResult
>({
  namespace: 'resource:topSongs',
  defaultFullPageLimit: DEFAULT_DETAIL_PAGE_LIMIT,
  defaultPreviewLimit: 3,
  fetchDetail: ({ extensionId, source, id, date, page, limit }) =>
    topSongsDetail({
      extensionId,
      source,
      id,
      date,
      page,
      limit,
    }),
  createEmptyResult: (page, limit) => ({
    list: [],
    total: 0,
    limit,
    page,
    info: { name: '' },
  }),
})

export const resetPreviewCache = (): void => {
  controller.resetPreviewCache()
}

export const resetListInfo = (extId: string, source: string): void => {
  controller.resetListInfo(extId, source)
}

export const resetAllListInfo = (): void => {
  controller.resetAllListInfo()
}

export const detail = (
  extensionId: string,
  source: string,
  id: string,
  date: string,
  page: number,
  limit: number
): {
  promise: Promise<Koda.IPCResource.TopSongsDetailResult>
  total: number
  info: Koda.Resource.TopSongsDetailInfo | null
} => controller.detail(extensionId, source, id, date, page, limit)

export const previewChart = (
  extensionId: string,
  source: string,
  id: string,
  limit = 3
): Promise<Koda.Music.MusicInfoOnline[]> => controller.preview(extensionId, source, id, limit)

export const topSongsDetailAll = async (
  extensionId: string,
  source: string,
  id: string,
  date: string
): Promise<Koda.Music.MusicInfoOnline[]> => {
  let limit = 10000
  const loadData = async (page: number): Promise<Koda.IPCResource.TopSongsDetailResult> => {
    return topSongsDetail({
      extensionId,
      source,
      id,
      date,
      limit,
      page,
    })
  }

  return loadData(1)
    .then(async (result) => {
      if (result.total <= result.limit) return result.list
      limit = result.limit
      if (!Number.isFinite(limit) || limit <= 0) return result.list

      const list = [...result.list]
      const maxPage = Math.ceil(result.total / limit)
      let page = 1
      while (++page <= maxPage) {
        const res = await loadData(page)
        if (!res.list.length) break
        list.push(...res.list)
      }
      return list
    })
    .then((list) => deduplicationList(list))
}
