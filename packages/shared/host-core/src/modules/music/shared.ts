import { existTimeExp } from '@any-listen/app/modules/music/utils'

import type { HostAdapter } from '../../adapter'

export const createMusicShared = (host: HostAdapter) => {
  const getCachedLyricInfo = async (musicInfo: AnyListen.Music.MusicInfo): Promise<AnyListen.Music.LyricInfo | null> => {
    const lrcInfo = await host.workers.dbService.getPlayerLyric(musicInfo.id)
    if (lrcInfo && existTimeExp.test(lrcInfo.lyric)) {
      return lrcInfo
    }
    return null
  }

  const saveLyricInfo = async (musicInfo: AnyListen.Music.MusicInfo, info: AnyListen.Music.LyricInfo) => {
    await host.workers.dbService.rawLyricSave(musicInfo.id, info)
  }

  const buildLyricInfo = async (lyricInfo: AnyListen.Music.LyricInfo): Promise<AnyListen.Music.LyricInfo> => {
    return lyricInfo
  }

  return {
    getCachedLyricInfo,
    saveLyricInfo,
    buildLyricInfo,
  }
}
