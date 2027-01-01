import { songlistDetailAll } from '@/modules/resource/songlist/detail/actions'
import { topSongsDetailAll } from '@/modules/resource/topSongs/detail/actions'
import { settingState } from '@/modules/setting/store/state'
import { setPause } from '@/plugins/player'

import * as commit from './commit'
import { setPlayListMusic } from './listRemoteAction'
import { createPlaylistLoaderCore, type OnlineListMetaInfo } from './playlistLoaderCore'
import { setPlayHistoryList } from './playerRemoteAction'
import { playerState } from './state'

export type { OnlineListMetaInfo }

export interface PlaylistLoaderDeps {
  setPlayMusicInfo: (info: Koda.Player.PlayMusicInfo | null, index?: number | null, historyListIndex?: number) => void
  handlePlay: () => void
}

export function createPlaylistLoader(deps: PlaylistLoaderDeps) {
  const { playQueueWithOrigin, playList, playOnlineList } = createPlaylistLoaderCore({
    state: playerState,
    setPause,
    setPlayMusicInfo: deps.setPlayMusicInfo,
    handlePlay: deps.handlePlay,
    commitSetPlayListMusic: commit.setPlayListMusic,
    commitSetPlayListId: commit.setPlayListId,
    commitSetIsLinkedList: commit.setIsLinkedList,
    commitSetPlaying: commit.setPlaying,
    commitResetShuffleOrder: (anchorItemId) => {
      if (settingState.setting['player.togglePlayMethod'] === 'random') {
        commit.resetShuffleOrder(anchorItemId)
      }
    },
    setPlayListMusic,
    setPlayHistoryList,
    isAutoCleanPlayedList: () => settingState.setting['player.isAutoCleanPlayedList'],
    getSonglistDetailAll: songlistDetailAll,
    getTopSongsDetailAll: topSongsDetailAll,
  })

  return {
    playQueueWithOrigin,
    playList,
    playOnlineList,
  }
}
