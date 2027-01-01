import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'
import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { musicComment } from '@/shared/ipc/resource'

export interface TrackHotCommentsState {
  trackId: string
  loading: boolean
  comments: Koda.Resource.MusicCommentItem[]
  musicInfo: Koda.Music.MusicInfo | null
}

const HOT_COMMENTS_MAX_ENTRIES = 30
const HOT_COMMENTS_TTL_MS = 30 * 60_000

const hotCommentsCache = createClientResourceCache<Koda.Resource.MusicCommentItem[]>({
  name: 'playDetail:hotComments',
  maxEntries: HOT_COMMENTS_MAX_ENTRIES,
  ttlMs: HOT_COMMENTS_TTL_MS,
  clearOnRelease: true,
  clearOnExtChange: true,
})

const sanitizeComments = (items: Koda.Resource.MusicCommentItem[]): Koda.Resource.MusicCommentItem[] => {
  const seen = new Set<string>()
  const out: Koda.Resource.MusicCommentItem[] = []
  for (const item of items) {
    const cleanText = (item.text || '').replace(/\s+/g, ' ').trim()
    if (!cleanText || seen.has(item.id)) continue
    seen.add(item.id)
    out.push({
      ...item,
      text: cleanText,
    })
  }
  return out
}

export const usePlayDetailHotComments = () => {
  let isShow = $state(false)
  let state = $state<TrackHotCommentsState>({
    trackId: '',
    loading: false,
    comments: [],
    musicInfo: null,
  })

  let requestSeq = 0

  const loadForCurrentTrack = async () => {
    const musicInfo = playerState.playMusicInfo?.musicInfo ?? null
    if (!musicInfo) {
      state = { trackId: '', loading: false, comments: [], musicInfo: null }
      return
    }
    const cacheKey = buildCacheKey(['all', musicInfo.meta.source, musicInfo.meta.musicId || musicInfo.id])
    const cached = hotCommentsCache.get(cacheKey)
    if (cached) {
      state = { trackId: musicInfo.id, loading: false, comments: cached, musicInfo }
      return
    }

    const seq = ++requestSeq
    state = { trackId: musicInfo.id, loading: true, comments: [], musicInfo }
    try {
      const list = await hotCommentsCache.getOrFetch(cacheKey, async () => {
        const res = await musicComment({
          extensionId: 'online-metadata',
          source: 'all',
          musicInfo,
          type: 'hot',
          page: 1,
          limit: 50,
        })
        return sanitizeComments(res.list ?? [])
      })
      if (seq !== requestSeq) return
      state = { trackId: musicInfo.id, loading: false, comments: list, musicInfo }
    } catch {
      if (seq !== requestSeq) return
      state = { trackId: musicInfo.id, loading: false, comments: [], musicInfo }
    }
  }

  $effect(() => {
    return isShowPlayDetail.subscribe((visible) => {
      isShow = visible
    })
  })

  $effect(() => {
    if (!isShow) return
    void loadForCurrentTrack()
    const off = playerEvent.on('musicChanged', () => {
      void loadForCurrentTrack()
    })
    return () => {
      off()
    }
  })

  return {
    get val() {
      return state
    },
  }
}
