// if (targetSong.key) { // 如果是已下载的歌曲
//   const filePath = path.join(appSetting['download.savePath'], targetSong.metadata.fileName)
//   // console.log(filePath)

// import {
//   getMusicUrl as getOnlineMusicUrl,
//   getPicUrl as getOnlinePicUrl,
//   getLyricInfo as getOnlineLyricInfo,
// } from '@any-listen/app/modules/music/online'
// import {
//   getMusicUrl as getDownloadMusicUrl,
//   getPicUrl as getDownloadPicUrl,
//   getLyricInfo as getDownloadLyricInfo,
// } from './download'

import { getLyricInfo as getOnlineLyric, getMusicUrl as getOnlineMusicUrl, getMusicPicUrl as getOnlinePicUrl } from './online'
import { buildLyricInfo } from './shared'

export const getMusicUrl = async (info: AnyListen.IPCMusic.GetMusicUrlInfo): Promise<AnyListen.IPCMusic.MusicUrlInfo> => {
  return getOnlineMusicUrl(info)
}

export const getMusicPic = async ({
  musicInfo,
  isRefresh = false,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  isRefresh?: boolean
}): Promise<AnyListen.IPCMusic.MusicPicInfo> => {
  return getOnlinePicUrl({ musicInfo, isRefresh })
}

export const getLyricInfo = async ({
  musicInfo,
  isRefresh = false,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  isRefresh?: boolean
}): Promise<AnyListen.IPCMusic.MusicLyricInfo> => {
  const info = await getOnlineLyric({ musicInfo, isRefresh })
  return { ...info, info: await buildLyricInfo(info.info) }
}
