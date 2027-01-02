import { trackCacheStore as defaultTrackCacheStore } from '@koda/app/cache'
import { existTimeExp } from '@koda/app/modules/music/utils'
import {
  getMusicLyric as defaultGetMusicLyricResource,
  getMusicLyricByExtensionSource as defaultGetMusicLyricByExtensionSource,
  getMusicPic as defaultGetMusicPicResource,
  getMusicPicByExtensionSource as defaultGetMusicPicByExtensionSource,
  getMusicUrl as defaultGetMusicUrlResource,
  getMusicUrlByExtensionSource as defaultGetMusicUrlByExtensionSource,
} from '@koda/app/modules/resources'
import { QUALITYS } from '@koda/common/constants'
import { normalizeCoverUrl } from '@koda/common/coverUrl'
import { buildMusicCacheId, getFileType } from '@koda/common/tools'

const KNOWN_QUALITIES: ReadonlySet<string> = new Set<string>(QUALITYS)
const normalizeMusicQuality = (raw: string | undefined, fallback: Koda.Music.Quality): Koda.Music.Quality =>
  raw && KNOWN_QUALITIES.has(raw) ? (raw as Koda.Music.Quality) : fallback

import type { HostAdapter } from '../../adapter'
import type { createMusicShared } from './shared'

export interface MusicTrackCacheStore {
  recordPlayUrl(musicInfo: Koda.Music.MusicInfo, playUrlKey: string, quality?: string): unknown
  recordCover(musicInfo: Koda.Music.MusicInfo, coverUrl: string): unknown
  recordLyric(musicInfo: Koda.Music.MusicInfo): unknown
  getCoverUrl(musicInfo: Koda.Music.MusicInfo): string | null
}

export interface MusicOnlineDeps {
  getMusicUrlResource?: typeof defaultGetMusicUrlResource
  getMusicUrlByExtensionSource?: typeof defaultGetMusicUrlByExtensionSource
  getMusicPicResource?: typeof defaultGetMusicPicResource
  getMusicPicByExtensionSource?: typeof defaultGetMusicPicByExtensionSource
  getMusicLyricResource?: typeof defaultGetMusicLyricResource
  getMusicLyricByExtensionSource?: typeof defaultGetMusicLyricByExtensionSource
  trackCacheStore?: MusicTrackCacheStore
}

export const createMusicOnline = (
  host: HostAdapter,
  shared: ReturnType<typeof createMusicShared>,
  deps: MusicOnlineDeps = {}
) => {
  const getMusicUrlResource = deps.getMusicUrlResource ?? defaultGetMusicUrlResource
  const getMusicUrlByExtensionSource = deps.getMusicUrlByExtensionSource ?? defaultGetMusicUrlByExtensionSource
  const getMusicPicResource = deps.getMusicPicResource ?? defaultGetMusicPicResource
  const getMusicPicByExtensionSource = deps.getMusicPicByExtensionSource ?? defaultGetMusicPicByExtensionSource
  const getMusicLyricResource = deps.getMusicLyricResource ?? defaultGetMusicLyricResource
  const getMusicLyricByExtensionSource = deps.getMusicLyricByExtensionSource ?? defaultGetMusicLyricByExtensionSource
  const cacheStore = deps.trackCacheStore ?? defaultTrackCacheStore

  const getMusicUrlByExtSource = async ({
    musicInfo,
    quality,
    isRefresh = false,
    extensionId,
    source,
  }: {
    musicInfo: Koda.Music.MusicInfoOnline
    extensionId: string
    source: string
    isRefresh?: boolean
    quality?: Koda.Music.Quality
  }): Promise<Koda.IPCMusic.MusicUrlInfo> => {
    const targetQuality: Koda.Music.Quality = quality ?? host.getSetting()['player.playQuality']
    const cachedUrl = await host.workers.dbService.getMusicUrl(buildMusicCacheId(musicInfo, targetQuality))
    if (cachedUrl && !isRefresh) return { isFromCache: true, quality: targetQuality, url: cachedUrl }
    const info = await getMusicUrlByExtensionSource({
      musicInfo,
      quality: targetQuality,
      type: getFileType(targetQuality),
      extensionId,
      source,
    })
    return {
      quality: normalizeMusicQuality(info.quality, targetQuality),
      url: info.url,
      isFromCache: false,
    }
  }

  const getMusicUrl = async ({
    musicInfo,
    quality,
    traceId,
    isRefresh = false,
  }: {
    musicInfo: Koda.Music.MusicInfo
    isRefresh?: boolean
    quality?: Koda.Music.Quality
    traceId?: string
  }): Promise<Koda.IPCMusic.MusicUrlInfo> => {
    const targetQuality: Koda.Music.Quality = quality ?? host.getSetting()['player.playQuality']
    const id = buildMusicCacheId(musicInfo, targetQuality)
    const cachedUrl = await host.workers.dbService.getMusicUrl(id)
    if (cachedUrl && !isRefresh) {
      return {
        isFromCache: true,
        quality: targetQuality,
        url: cachedUrl,
        ...(traceId !== undefined ? { traceId } : {}),
      }
    }
    const info = await getMusicUrlResource({
      musicInfo,
      quality: targetQuality,
      type: getFileType(targetQuality),
    })
    void host.workers.dbService.musicUrlSave([{ id, url: info.url }])
    cacheStore.recordPlayUrl(musicInfo, id, targetQuality)
    return {
      quality: normalizeMusicQuality(info.quality, targetQuality),
      url: info.url,
      isFromCache: false,
      ...(traceId !== undefined ? { traceId } : {}),
    }
  }

  const getMusicPicByExtSource = async ({
    musicInfo,
    isRefresh = false,
    extensionId,
    source,
  }: {
    musicInfo: Koda.Music.MusicInfoOnline
    extensionId: string
    source: string
    isRefresh?: boolean
    quality?: string
  }): Promise<Koda.IPCMusic.MusicPicInfo> => {
    if (musicInfo.meta.picUrl && !isRefresh) {
      return {
        isFromCache: true,
        url: musicInfo.meta.picUrl,
      }
    }
    const url = await getMusicPicByExtensionSource({
      musicInfo,
      extensionId,
      source,
    })
    return {
      url,
      isFromCache: false,
    }
  }

  const getMusicPicUrl = async ({
    musicInfo,
    isRefresh = false,
  }: {
    musicInfo: Koda.Music.MusicInfo
    isRefresh?: boolean
  }): Promise<Koda.IPCMusic.MusicPicInfo> => {
    const existingPic = normalizeCoverUrl(musicInfo.meta.picUrl)
    const cachedCover = normalizeCoverUrl(cacheStore.getCoverUrl(musicInfo))

    if (!isRefresh) {
      if (existingPic) {
        return {
          isFromCache: true,
          url: existingPic,
        }
      }
      if (cachedCover) {
        return {
          isFromCache: true,
          url: cachedCover,
        }
      }
    }

    const excludeUrls: string[] = []
    if (isRefresh) {
      if (musicInfo.meta.picUrl) excludeUrls.push(musicInfo.meta.picUrl)
      if (existingPic) excludeUrls.push(existingPic)
      if (cachedCover) excludeUrls.push(cachedCover)
    }

    const url = await getMusicPicResource({
      musicInfo,
      isRefresh,
      excludeUrls: excludeUrls.length ? excludeUrls : undefined,
    })
    musicInfo.meta.picUrl = url
    cacheStore.recordCover(musicInfo, url)
    return {
      url,
      isFromCache: false,
    }
  }

  const getLyricInfoByExtSource = async ({
    musicInfo,
    isRefresh = false,
    extensionId,
    source,
  }: {
    musicInfo: Koda.Music.MusicInfoOnline
    extensionId: string
    source: string
    isRefresh?: boolean
    quality?: string
  }): Promise<Koda.IPCMusic.MusicLyricInfo> => {
    if (!isRefresh) {
      const lyricInfo = await shared.getCachedLyricInfo(musicInfo)
      if (lyricInfo) return { info: lyricInfo, isFromCache: false }
    }
    const info = await getMusicLyricByExtensionSource({
      musicInfo,
      extensionId,
      source,
    })
    void shared.saveLyricInfo(musicInfo, info)
    return {
      info,
      isFromCache: false,
    }
  }

  const getLyricInfo = async ({
    musicInfo,
    isRefresh = false,
  }: {
    musicInfo: Koda.Music.MusicInfo
    listId?: string | null
    isRefresh?: boolean
  }): Promise<Koda.IPCMusic.MusicLyricInfo> => {
    if (!isRefresh) {
      const local = await shared.getCachedLyricInfo(musicInfo)
      if (local) {
        return { info: local, isFromCache: true }
      }
    }
    const remote = await getMusicLyricResource({ musicInfo }).catch(() => null)
    if (remote) {
      if (existTimeExp.test(remote.lyric)) {
        void shared.saveLyricInfo(musicInfo, remote)
        cacheStore.recordLyric(musicInfo)
      }
      return {
        info: remote,
        isFromCache: false,
      }
    }
    const fallback = await shared.getCachedLyricInfo(musicInfo)
    if (fallback) {
      return { info: fallback, isFromCache: true }
    }
    throw new Error('get lyric info failed')
  }

  return {
    getMusicUrlByExtSource,
    getMusicUrl,
    getMusicPicByExtSource,
    getMusicPicUrl,
    getLyricInfoByExtSource,
    getLyricInfo,
  }
}
