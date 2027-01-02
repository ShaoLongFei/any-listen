import { deduplicationList } from '@koda/common/tools'

import { createDetailCacheController } from '@/modules/resource/detailCacheCore'
import { songlistDetail } from '@/shared/ipc/resource'

const DEFAULT_DETAIL_PAGE_LIMIT = 10000

const controller = createDetailCacheController<
  Koda.Music.MusicInfoOnline,
  Koda.Resource.SongListDetailInfo,
  Koda.IPCResource.SonglistDetailResult
>({
  namespace: 'resource:songlist',
  defaultFullPageLimit: DEFAULT_DETAIL_PAGE_LIMIT,
  defaultPreviewLimit: 30,
  fetchDetail: ({ extensionId, source, id, page, limit }) =>
    songlistDetail({
      extensionId,
      source,
      id,
      page,
      limit,
    }),
  createEmptyResult: (page, limit) => ({
    list: [],
    total: 0,
    info: { name: '' },
    limit,
    page,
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
  page: number,
  limit: number
): {
  promise: Promise<Koda.IPCResource.SonglistDetailResult>
  total: number
  info: Koda.Resource.SongListDetailInfo | null
} => controller.detail(extensionId, source, id, '', page, limit)

export const previewSonglist = (
  extensionId: string,
  source: string,
  id: string,
  limit = 30
): Promise<Koda.Music.MusicInfoOnline[]> => controller.preview(extensionId, source, id, limit)

export const songlistDetailAll = async (
  extensionId: string,
  source: string,
  id: string
): Promise<Koda.Music.MusicInfoOnline[]> => {
  let limit = DEFAULT_DETAIL_PAGE_LIMIT
  const loadData = async (page: number): Promise<Koda.IPCResource.SonglistDetailResult> => {
    return songlistDetail({
      extensionId,
      source,
      id,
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
