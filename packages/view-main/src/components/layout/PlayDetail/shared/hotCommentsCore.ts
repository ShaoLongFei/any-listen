import { buildCacheKey, type ClientResourceCache } from '../../../../shared/cache/clientResourceCache'

export interface TrackHotCommentsState {
  trackId: string
  loading: boolean
  comments: Koda.Resource.MusicCommentItem[]
  musicInfo: Koda.Music.MusicInfo | null
}

export const HOT_COMMENTS_MAX_ENTRIES = 30
export const HOT_COMMENTS_TTL_MS = 30 * 60_000

export const sanitizeComments = (items: Koda.Resource.MusicCommentItem[]): Koda.Resource.MusicCommentItem[] => {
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

export interface HotCommentsControllerDeps {
  cache: ClientResourceCache<Koda.Resource.MusicCommentItem[]>
  getCurrentTrack: () => Koda.Music.MusicInfo | null
  fetchHotComments: (musicInfo: Koda.Music.MusicInfo) => Promise<Koda.IPCResource.MusicCommentResult>
  onStateChange: (next: TrackHotCommentsState) => void
}

export const createHotCommentsController = (deps: HotCommentsControllerDeps) => {
  let requestSeq = 0

  const invalidate = (): void => {
    requestSeq += 1
  }

  const loadForCurrentTrack = async (): Promise<void> => {
    const seq = ++requestSeq
    const musicInfo = deps.getCurrentTrack()
    if (!musicInfo) {
      deps.onStateChange({ trackId: '', loading: false, comments: [], musicInfo: null })
      return
    }

    const cacheKey = buildCacheKey(['all', musicInfo.meta.source, musicInfo.meta.musicId || musicInfo.id])
    const cached = deps.cache.get(cacheKey)
    if (cached) {
      deps.onStateChange({ trackId: musicInfo.id, loading: false, comments: cached, musicInfo })
      return
    }

    deps.onStateChange({ trackId: musicInfo.id, loading: true, comments: [], musicInfo })
    try {
      const list = await deps.cache.getOrFetch(cacheKey, async () => {
        const res = await deps.fetchHotComments(musicInfo)
        return sanitizeComments(res.list ?? [])
      })
      // Never poison the long-lived cache with empty lists (e.g. extensions still starting or offline fallback).
      if (list.length === 0 && deps.cache.peek(cacheKey)?.length === 0) {
        deps.cache.delete(cacheKey)
      }
      if (seq !== requestSeq) return
      deps.onStateChange({ trackId: musicInfo.id, loading: false, comments: list, musicInfo })
    } catch {
      if (seq !== requestSeq) return
      deps.onStateChange({ trackId: musicInfo.id, loading: false, comments: [], musicInfo })
    }
  }

  return {
    loadForCurrentTrack,
    invalidate,
  }
}
