import { LIST_IDS } from '@any-listen/common/constants'
import { checkPicUrl } from '@any-listen/web'

import { appState } from '@/modules/app/store/state'
import { getListMusics } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'

import * as commit from './commit'
import { playerEvent } from './event'
import { buildPlayerMusicInfo, createMetadataLoader } from './metadataLoaderCore'
import { getMusicLyric, getMusicPic } from './playerRemoteAction'
import { playerState } from './state'

export { buildPlayerMusicInfo }

export const checkCollectMusic = async (musicId?: string): Promise<boolean> => {
  if (!musicId) return false
  const list = await getListMusics(LIST_IDS.LOVE)
  return list.some((m) => m.id === musicId)
}

const loader = createMetadataLoader({
  getCurrentTrackId: () => playerState.playMusicInfo?.musicInfo.id ?? null,
  getCurrentPic: () => playerState.musicInfo.pic,
  setMusicInfo: (info) => commit.setMusicInfo(info),
  setStatusText: (text) => commit.setStatusText(text),
  onPicUpdated: (pic) => playerEvent.picUpdated(pic),
  onLyricUpdated: (lyricInfo) => playerEvent.lyricUpdated(lyricInfo),
  fetchMusicPic: (params) => getMusicPic(params),
  checkPicUrl: (url) => checkPicUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost),
  fetchMusicLyric: (params) => getMusicLyric(params),
  checkCollect: (musicId) => checkCollectMusic(musicId),
  lyricLoadErrorText: () => i18n.t('lyric__load_error'),
})

export const loadImageUrl = (info: AnyListen.Player.PlayMusicInfo, refresh?: boolean, retryCount = 0) =>
  loader.loadImageUrl(info, refresh, retryCount)

export const loadMusicLyric = (info: AnyListen.Player.PlayMusicInfo) => loader.loadMusicLyric(info)

export const hydrateTrackMetadata = (info: AnyListen.Player.PlayMusicInfo) => loader.hydrate(info)

export const resetMetadataGeneration = () => {
  loader.nextGeneration()
}
