/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { buildTrackBundleKey, trackCacheStore } from '../cache/trackCacheStore'
import {
  AGGREGATED_HOT_LIMIT,
  fetchAggregatedHotComments,
  PER_PLATFORM_HOT_LIMIT,
} from './commentAggregate'
import { findMusic as findMusicByExt } from './search/music'
import { resourceState, services } from './shared'

const inFlightAggregated = new Map<string, Promise<AnyListen.IPCResource.MusicCommentResult>>()

const fetchMultiPlatformHotComments = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  limit?: number
): Promise<AnyListen.IPCResource.MusicCommentResult> => {
  const targetLimit = limit ?? AGGREGATED_HOT_LIMIT
  const cached = trackCacheStore.getHotComments(musicInfo, Date.now(), {
    requireAggregated: true,
    minLimit: targetLimit,
  })
  if (cached) return cached

  const key = buildTrackBundleKey(musicInfo)
  const existing = inFlightAggregated.get(key)
  if (existing) return existing

  const task = (async () => {
    const commentSources = resourceState.resources.musicComment ?? []
    const searchSources = resourceState.resources.musicSearch ?? []
    const searchById = new Map(searchSources.map((s) => [s.id, s]))

    const aggregated = await fetchAggregatedHotComments(musicInfo, {
      sources: commentSources.map((s) => ({ extensionId: s.extensionId, id: s.id })),
      perPlatformLimit: PER_PLATFORM_HOT_LIMIT,
      maxTotal: targetLimit,
      findOnPlatform: async (platform, info) => {
        const searchSrc = searchById.get(platform.id)
        if (!searchSrc) return null
        return findMusicByExt({
          extensionId: searchSrc.extensionId,
          source: searchSrc.id,
          name: info.name,
          singer: info.singer,
          albumName: info.meta.albumName,
          interval: info.interval,
        }).catch(() => null)
      },
      fetchPlatformHotComments: async (platform, targetMusic, perLimit) => {
        const res = await services.extensionSerive.resourceAction('musicComment', {
          extensionId: platform.extensionId,
          source: platform.id,
          musicInfo: targetMusic,
          type: 'hot',
          page: 1,
          limit: perLimit,
        })
        return res?.list ?? []
      },
    })

    if (aggregated.list.length > 0) {
      trackCacheStore.recordHotComments(musicInfo, aggregated, Date.now(), true)
    }
    return aggregated
  })().finally(() => {
    inFlightAggregated.delete(key)
  })

  inFlightAggregated.set(key, task)
  return task
}

export const musicComment = async ({
  extensionId,
  source,
  musicInfo,
  type,
  id,
  page,
  limit,
}: {
  extensionId: string
  source: string
  musicInfo: AnyListen.Music.MusicInfoOnline
  type: AnyListen.IPCExtension.MusicCommentParams['type']
  id?: string
  page: number
  limit?: number
}): Promise<AnyListen.IPCResource.MusicCommentResult> => {
  if (source === 'all' && type === 'hot' && page === 1 && !id) {
    return fetchMultiPlatformHotComments(musicInfo, limit)
  }

  const result = await services.extensionSerive.resourceAction('musicComment', {
    extensionId,
    source,
    musicInfo,
    type,
    limit,
    page,
    id,
  })
  return {
    list: result.list ?? [],
    total: result.total,
    limit: result.limit ?? 30,
    page: result.page ?? 1,
  }
}
