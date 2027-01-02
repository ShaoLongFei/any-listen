import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'
import { createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { musicComment } from '@/shared/ipc/resource'

import {
  createHotCommentsController,
  HOT_COMMENTS_MAX_ENTRIES,
  HOT_COMMENTS_TTL_MS,
  type TrackHotCommentsState,
} from './hotCommentsCore'

export type { TrackHotCommentsState }

const hotCommentsCache = createClientResourceCache<Koda.Resource.MusicCommentItem[]>({
  name: 'playDetail:hotComments',
  maxEntries: HOT_COMMENTS_MAX_ENTRIES,
  ttlMs: HOT_COMMENTS_TTL_MS,
  clearOnRelease: true,
  clearOnExtChange: true,
})

export const usePlayDetailHotComments = () => {
  let isShow = $state(false)
  let state = $state<TrackHotCommentsState>({
    trackId: '',
    loading: false,
    comments: [],
    musicInfo: null,
  })

  const controller = createHotCommentsController({
    cache: hotCommentsCache,
    getCurrentTrack: () => playerState.playMusicInfo?.musicInfo ?? null,
    fetchHotComments: (musicInfo) =>
      musicComment({
        extensionId: 'online-metadata',
        source: 'all',
        musicInfo,
        type: 'hot',
        page: 1,
        limit: 50,
      }),
    onStateChange: (next) => {
      state = next
    },
  })

  $effect(() => {
    return isShowPlayDetail.subscribe((visible) => {
      isShow = visible
    })
  })

  $effect(() => {
    if (!isShow) return
    void controller.loadForCurrentTrack()
    const off = playerEvent.on('musicChanged', () => {
      void controller.loadForCurrentTrack()
    })
    return () => {
      off()
      controller.invalidate()
    }
  })

  return {
    get val() {
      return state
    },
  }
}
