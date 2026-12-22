import { buildTrackBundleKey, trackCacheStore } from '../cache/trackCacheStore'

const CATALOG_EXTENSION_ID = 'online-metadata'
const MAX_CONCURRENT_ASSET_PREFETCH = 4
const inFlight = new Set<string>()
const queue: AnyListen.Music.MusicInfoOnline[] = []
let activeCount = 0

export interface TrackAssetPrefetchDeps {
  fetchCover?: (musicInfo: AnyListen.Music.MusicInfoOnline) => Promise<string | null>
  fetchLyric?: (musicInfo: AnyListen.Music.MusicInfoOnline) => Promise<AnyListen.Music.LyricInfo | null>
  saveLyric?: (musicInfo: AnyListen.Music.MusicInfoOnline, lyric: AnyListen.Music.LyricInfo) => Promise<void>
  hasCachedLyric?: (musicInfo: AnyListen.Music.MusicInfoOnline) => Promise<boolean>
  fetchHotComments?: (musicInfo: AnyListen.Music.MusicInfoOnline) => Promise<AnyListen.IPCResource.MusicCommentResult | null>
}

const defaultDeps: Required<TrackAssetPrefetchDeps> = {
  async fetchCover(musicInfo) {
    if (musicInfo.meta.picUrl) return musicInfo.meta.picUrl
    const { getExtSource } = await import('./utils')
    if (!getExtSource('musicPic', [], musicInfo.meta.source)) return null
    const { getMusicPic } = await import('./musicPic')
    return getMusicPic({ musicInfo }).catch(() => null)
  },
  async hasCachedLyric(musicInfo) {
    try {
      const { workers } = await import('../worker')
      const cached = await workers.dbService.getRawLyric(musicInfo.id)
      return Boolean(cached?.lyric)
    } catch {
      return false
    }
  },
  async fetchLyric(musicInfo) {
    const { getExtSource } = await import('./utils')
    if (!getExtSource('musicLyric', [], musicInfo.meta.source) && !getExtSource('musicSearch', [])) return null
    const { getMusicLyric } = await import('./lyric')
    return getMusicLyric({ musicInfo }).catch(() => null)
  },
  async saveLyric(musicInfo, lyric) {
    try {
      const { workers } = await import('../worker')
      await workers.dbService.rawLyricSave(musicInfo.id, lyric)
    } catch {}
  },
  async fetchHotComments(musicInfo) {
    const { getExtSource } = await import('./utils')
    if (!getExtSource('musicComment', [])) return null
    const { musicComment } = await import('./comment')
    return musicComment({
      extensionId: CATALOG_EXTENSION_ID,
      source: 'all',
      musicInfo,
      type: 'hot',
      page: 1,
      limit: 20,
    }).catch(() => null)
  },
}

export const prefetchTrackAssetsNow = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  deps: TrackAssetPrefetchDeps = {}
): Promise<void> => {
  const d = { ...defaultDeps, ...deps }
  const status = trackCacheStore.hasCompleteAssets(musicInfo)

  const tasks: Array<Promise<unknown>> = []

  // 1. Cover URL
  if (!status.cover) {
    tasks.push(
      d.fetchCover(musicInfo).then((url) => {
        if (url) trackCacheStore.recordCover(musicInfo, url)
      })
    )
  } else if (musicInfo.meta.picUrl && !trackCacheStore.getCoverUrl(musicInfo)) {
    trackCacheStore.recordCover(musicInfo, musicInfo.meta.picUrl)
  }

  // 2. Synced Lyric (with cross-platform fallback)
  if (!status.lyric) {
    tasks.push(
      d.hasCachedLyric(musicInfo).then(async (alreadyInDb) => {
        if (alreadyInDb) {
          trackCacheStore.recordLyric(musicInfo)
          return
        }
        const lyric = await d.fetchLyric(musicInfo)
        if (lyric?.lyric) {
          await d.saveLyric(musicInfo, lyric)
          trackCacheStore.recordLyric(musicInfo)
        }
      })
    )
  }

  // 3. Hot Comments (multi-platform top 10 each -> top 20 by likes)
  if (!status.comments) {
    tasks.push(
      d.fetchHotComments(musicInfo).then((comments) => {
        if (comments && comments.list.length > 0) {
          trackCacheStore.recordHotComments(musicInfo, comments, Date.now(), true)
        }
      })
    )
  }

  if (tasks.length) {
    await Promise.allSettled(tasks)
  }
}

const pumpAssetQueue = () => {
  while (activeCount < MAX_CONCURRENT_ASSET_PREFETCH && queue.length > 0) {
    const next = queue.shift()!
    const key = buildTrackBundleKey(next)
    activeCount++
    void prefetchTrackAssetsNow(next)
      .catch(() => {})
      .finally(() => {
        activeCount--
        inFlight.delete(key)
        pumpAssetQueue()
      })
  }
}

export const scheduleTrackAssetPrefetch = (musicInfo: AnyListen.Music.MusicInfo): void => {
  if (!musicInfo || musicInfo.isLocal || musicInfo.meta.source === 'webdav') return
  const status = trackCacheStore.hasCompleteAssets(musicInfo)
  if (status.cover && status.lyric && status.comments) return
  const key = buildTrackBundleKey(musicInfo)
  if (inFlight.has(key)) return
  inFlight.add(key)
  queue.push(musicInfo)
  pumpAssetQueue()
}
