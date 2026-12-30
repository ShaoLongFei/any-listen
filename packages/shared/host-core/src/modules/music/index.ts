import {
  resolveDownloadedCoverUrl as defaultResolveDownloadedCoverUrl,
  resolveDownloadedPlaybackUrl as defaultResolveDownloadedPlaybackUrl,
} from '@any-listen/app/modules/download/playbackAsset'

import type { HostAdapter } from '../../adapter'
import { createMusicOnline, type MusicOnlineDeps } from './online'
import { createMusicShared } from './shared'

export interface MusicModuleDeps extends MusicOnlineDeps {
  resolveDownloadedPlaybackUrl?: typeof defaultResolveDownloadedPlaybackUrl
  resolveDownloadedCoverUrl?: typeof defaultResolveDownloadedCoverUrl
}

export const createMusicModule = (host: HostAdapter, deps: MusicModuleDeps = {}) => {
  const resolveDownloadedPlaybackUrl = deps.resolveDownloadedPlaybackUrl ?? defaultResolveDownloadedPlaybackUrl
  const resolveDownloadedCoverUrl = deps.resolveDownloadedCoverUrl ?? defaultResolveDownloadedCoverUrl
  const shared = createMusicShared(host)
  const online = createMusicOnline(host, shared, deps)

  const getMusicUrl = async (info: AnyListen.IPCMusic.GetMusicUrlInfo): Promise<AnyListen.IPCMusic.MusicUrlInfo> => {
    if (!info.isRefresh) {
      const downloaded = await resolveDownloadedPlaybackUrl(info.musicInfo)
      if (downloaded) {
        return {
          url: downloaded.url,
          quality: downloaded.quality,
          isFromCache: true,
          ...(info.traceId ? { traceId: info.traceId } : {}),
        }
      }
    }
    return online.getMusicUrl(info)
  }

  const getMusicPic = async ({
    musicInfo,
    isRefresh = false,
  }: {
    musicInfo: AnyListen.Music.MusicInfo
    isRefresh?: boolean
  }): Promise<AnyListen.IPCMusic.MusicPicInfo> => {
    if (!isRefresh) {
      const downloadedCover = await resolveDownloadedCoverUrl(musicInfo)
      if (downloadedCover) {
        return {
          url: downloadedCover,
          isFromCache: true,
        }
      }
    }
    return online.getMusicPicUrl({ musicInfo, isRefresh })
  }

  const getLyricInfo = async ({
    musicInfo,
    isRefresh = false,
  }: {
    musicInfo: AnyListen.Music.MusicInfo
    isRefresh?: boolean
  }): Promise<AnyListen.IPCMusic.MusicLyricInfo> => {
    const info = await online.getLyricInfo({ musicInfo, isRefresh })
    return { ...info, info: await shared.buildLyricInfo(info.info) }
  }

  return {
    getMusicUrl,
    getMusicPic,
    getLyricInfo,
    getMusicUrlByExtSource: online.getMusicUrlByExtSource,
    getMusicPicByExtSource: online.getMusicPicByExtSource,
    getLyricInfoByExtSource: online.getLyricInfoByExtSource,
    getCachedLyricInfo: shared.getCachedLyricInfo,
    saveLyricInfo: shared.saveLyricInfo,
    buildLyricInfo: shared.buildLyricInfo,
  }
}

export type { MusicOnlineDeps, MusicTrackCacheStore } from './online'
