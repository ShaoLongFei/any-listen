import { existTimeExp } from '@koda/app/modules/music/utils'

import type { HostAdapter } from '../../adapter'

export const createMusicShared = (host: HostAdapter) => {
  const getCachedLyricInfo = async (musicInfo: Koda.Music.MusicInfo): Promise<Koda.Music.LyricInfo | null> => {
    const lrcInfo = await host.workers.dbService.getPlayerLyric(musicInfo.id)
    if (lrcInfo && existTimeExp.test(lrcInfo.lyric)) {
      return lrcInfo
    }
    return null
  }

  const saveLyricInfo = async (musicInfo: Koda.Music.MusicInfo, info: Koda.Music.LyricInfo) => {
    if (!existTimeExp.test(info.lyric)) return
    await host.workers.dbService.rawLyricSave(musicInfo.id, info)
  }

  const buildLyricInfo = async (lyricInfo: Koda.Music.LyricInfo): Promise<Koda.Music.LyricInfo> => {
    return lyricInfo
  }

  return {
    getCachedLyricInfo,
    saveLyricInfo,
    buildLyricInfo,
  }
}
