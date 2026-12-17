import { musicComment } from '@/shared/ipc/resource'
import { playerState } from '@/modules/player/store/state'
import { playerEvent } from '@/modules/player/store/event'
import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'

export interface TrackHotCommentsState {
  trackId: string
  loading: boolean
  comments: AnyListen.Resource.MusicCommentItem[]
  musicInfo: AnyListen.Music.MusicInfo | null
}

const memoryCache = new Map<string, AnyListen.Resource.MusicCommentItem[]>()
const MAX_CACHE = 30

const sanitizeComments = (items: AnyListen.Resource.MusicCommentItem[]): AnyListen.Resource.MusicCommentItem[] => {
  const seen = new Set<string>()
  const out: AnyListen.Resource.MusicCommentItem[] = []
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
    if (!musicInfo || musicInfo.isLocal || musicInfo.meta.source === 'webdav') {
      state = { trackId: musicInfo?.id ?? '', loading: false, comments: [], musicInfo }
      return
    }
    const cacheKey = `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`
    const cached = memoryCache.get(cacheKey)
    if (cached) {
      state = { trackId: musicInfo.id, loading: false, comments: cached, musicInfo }
      return
    }

    const seq = ++requestSeq
    state = { trackId: musicInfo.id, loading: true, comments: [], musicInfo }
    try {
      const res = await musicComment({
        extensionId: 'online-metadata',
        source: musicInfo.meta.source,
        musicInfo,
        type: 'hot',
        page: 1,
        limit: 20,
      })
      if (seq !== requestSeq) return
      const list = sanitizeComments(res.list ?? [])
      if (memoryCache.size >= MAX_CACHE) {
        const firstKey = memoryCache.keys().next().value
        if (firstKey) memoryCache.delete(firstKey)
      }
      memoryCache.set(cacheKey, list)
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
