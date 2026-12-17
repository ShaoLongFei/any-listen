import { trackCacheStore } from '@any-listen/app/cache'
import {
  getMusicLyricByExtensionSource,
  getMusicLyric as getMusicLyricResource,
  getMusicPicByExtensionSource,
  getMusicPic as getMusicPicResource,
  getMusicUrlByExtensionSource,
  getMusicUrl as getMusicUrlResource,
} from '@any-listen/app/modules/resources'
import { buildMusicCacheId, getFileType } from '@any-listen/common/tools'

import { appState } from '@/app'
import { workers } from '@/worker'

import { getCachedLyricInfo, saveLyricInfo } from './shared'

export const getMusicUrlByExtSource = async ({
  musicInfo,
  quality,
  isRefresh = false,
  extensionId,
  source,
}: {
  musicInfo: AnyListen.Music.MusicInfoOnline
  extensionId: string
  source: string
  isRefresh?: boolean
  quality?: string
}): Promise<AnyListen.IPCMusic.MusicUrlInfo> => {
  const targetQuality = quality ?? appState.appSetting['player.playQuality']
  const cachedUrl = await workers.dbService.getMusicUrl(buildMusicCacheId(musicInfo, targetQuality))
  if (cachedUrl && !isRefresh) return { isFromCache: true, quality: targetQuality, url: cachedUrl }
  const info = await getMusicUrlByExtensionSource({
    musicInfo,
    quality: targetQuality,
    type: getFileType(targetQuality),
    extensionId,
    source,
  })
  return {
    quality: info.quality,
    url: info.url,
    isFromCache: false,
  }
}

export const getMusicUrl = async ({
  musicInfo,
  quality,
  traceId,
  isRefresh = false,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  isRefresh?: boolean
  quality?: string
  traceId?: string
}): Promise<AnyListen.IPCMusic.MusicUrlInfo> => {
  const targetQuality = quality ?? appState.appSetting['player.playQuality']
  const id = buildMusicCacheId(musicInfo, targetQuality)
  const cachedUrl = await workers.dbService.getMusicUrl(id)
  if (cachedUrl && !isRefresh) return { isFromCache: true, quality: targetQuality, url: cachedUrl, traceId }
  const info = await getMusicUrlResource({
    musicInfo,
    quality: targetQuality,
    type: getFileType(targetQuality),
  })
  void workers.dbService.musicUrlSave([{ id, url: info.url }])
  trackCacheStore.recordPlayUrl(musicInfo, id, targetQuality)
  return {
    quality: info.quality,
    url: info.url,
    isFromCache: false,
  }
}

export const getMusicPicByExtSource = async ({
  musicInfo,
  isRefresh = false,
  extensionId,
  source,
}: {
  musicInfo: AnyListen.Music.MusicInfoOnline
  extensionId: string
  source: string
  isRefresh?: boolean
  quality?: string
}): Promise<AnyListen.IPCMusic.MusicPicInfo> => {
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
export const getMusicPicUrl = async ({
  musicInfo,
  isRefresh = false,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  isRefresh?: boolean
}): Promise<AnyListen.IPCMusic.MusicPicInfo> => {
  if (!isRefresh) {
    if (musicInfo.meta.picUrl) {
      trackCacheStore.recordCover(musicInfo, musicInfo.meta.picUrl)
      return {
        isFromCache: true,
        url: musicInfo.meta.picUrl,
      }
    }
    const cachedCover = trackCacheStore.getCoverUrl(musicInfo)
    if (cachedCover) {
      return {
        isFromCache: true,
        url: cachedCover,
      }
    }
  }
  const url = await getMusicPicResource({ musicInfo })
  musicInfo.meta.picUrl = url
  trackCacheStore.recordCover(musicInfo, url)
  return {
    url,
    isFromCache: false,
  }
}

export const getLyricInfoByExtSource = async ({
  musicInfo,
  isRefresh = false,
  extensionId,
  source,
}: {
  musicInfo: AnyListen.Music.MusicInfoOnline
  extensionId: string
  source: string
  isRefresh?: boolean
  quality?: string
}): Promise<AnyListen.IPCMusic.MusicLyricInfo> => {
  if (!isRefresh) {
    const lyricInfo = await getCachedLyricInfo(musicInfo)
    if (lyricInfo) return { info: lyricInfo, isFromCache: false }
  }
  const info = await getMusicLyricByExtensionSource({
    musicInfo,
    extensionId,
    source,
  })
  void saveLyricInfo(musicInfo, info)
  return {
    info,
    isFromCache: false,
  }
}
export const getLyricInfo = async ({
  musicInfo,
  isRefresh = false,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  listId?: string | null
  isRefresh?: boolean
}): Promise<AnyListen.IPCMusic.MusicLyricInfo> => {
  if (!isRefresh) {
    const local = await getCachedLyricInfo(musicInfo)
    if (local) {
      return { info: local, isFromCache: true }
    }
  }
  const remote = await getMusicLyricResource({ musicInfo }).catch(() => null)
  if (remote) {
    void saveLyricInfo(musicInfo, remote)
    trackCacheStore.recordLyric(musicInfo)
    return {
      info: remote,
      isFromCache: false,
    }
  }
  const fallback = await getCachedLyricInfo(musicInfo)
  if (fallback) {
    return { info: fallback, isFromCache: true }
  }
  throw new Error('get lyric info failed')
}
