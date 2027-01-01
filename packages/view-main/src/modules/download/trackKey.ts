import { buildTrackIdFromMusicInfo } from '@koda/common/trackId'

export const buildTrackKey = (musicInfo: Koda.Music.MusicInfo): string => {
  return buildTrackIdFromMusicInfo(musicInfo)
}
