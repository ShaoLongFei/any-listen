import { musicSearch } from '@/shared/ipc/resource'

import { buildMusicSearchCacheKey, createMusicSearchCacheController } from './cacheCore'

const controller = createMusicSearchCacheController<Koda.IPCResource.MusicListResult>((params) =>
  musicSearch(params)
)

export { buildMusicSearchCacheKey }

export const parseRequestKey = (params: string) => {
  try {
    return JSON.parse(params) as {
      extId: string
      source: string
      page: number
      limit: number
      text: string
      artist?: string
    }
  } catch {
    return null
  }
}

export const resetListInfo = (extId: string, source: string): void => {
  controller.resetListInfo(extId, source)
}

export const resetAllListInfo = (): void => {
  controller.resetAllListInfo()
}

export const search = (
  extensionId: string,
  source: string,
  name: string,
  artist: string,
  page: number,
  limit: number
): {
  promise: Promise<Koda.IPCResource.MusicListResult>
  total: number
} =>
  controller.search(extensionId, source, name, artist, page, limit, (p, l) => ({
    list: [],
    total: 0,
    limit: l,
    page: p,
  }))

export { findMusic } from '@/shared/ipc/resource'
