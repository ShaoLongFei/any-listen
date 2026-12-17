/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { trackCacheStore } from '../cache/trackCacheStore'
import { services } from '../resources/shared'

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
  if (type === 'hot' && page === 1 && !id) {
    const cached = trackCacheStore.getHotComments(musicInfo)
    if (cached) return cached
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
  const normalized: AnyListen.IPCResource.MusicCommentResult = {
    list: result.list ?? [],
    total: result.total,
    limit: result.limit ?? 30,
    page: result.page ?? 1,
  }
  if (type === 'hot' && page === 1 && !id) {
    trackCacheStore.recordHotComments(musicInfo, normalized)
  }
  return normalized
}
