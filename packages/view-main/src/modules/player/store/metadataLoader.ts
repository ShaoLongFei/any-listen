import { LIST_IDS } from '@koda/common/constants'
import { checkPicUrl } from '@koda/web'

import { appState } from '@/modules/app/store/state'
import { getListMusics } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { entityStore } from '@/stores/entities.svelte'

import * as commit from './commit'
import { playerEvent } from './event'
import { buildPlayerMusicInfo, createMetadataLoader } from './metadataLoaderCore'
import { getMusicLyric, getMusicPic } from './playerRemoteAction'
import { playerState } from './state'

export { buildPlayerMusicInfo }

export const checkCollectMusic = async (
  musicOrId?: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'> | null
): Promise<boolean> => {
  if (!musicOrId) return false
  if (!entityStore.hasPlaylistTracks(LIST_IDS.LOVE)) {
    await getListMusics(LIST_IDS.LOVE)
  }
  return entityStore.hasPlaylistTrack(LIST_IDS.LOVE, musicOrId)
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

export const loadImageUrl = (info: Koda.Player.PlayMusicInfo, refresh?: boolean, retryCount = 0) =>
  loader.loadImageUrl(info, refresh, retryCount)

export const loadMusicLyric = (info: Koda.Player.PlayMusicInfo) => loader.loadMusicLyric(info)

export const hydrateTrackMetadata = (info: Koda.Player.PlayMusicInfo) => loader.hydrate(info)

export const resetMetadataGeneration = () => {
  loader.nextGeneration()
}
