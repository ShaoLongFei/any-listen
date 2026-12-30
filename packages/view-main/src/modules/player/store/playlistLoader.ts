import { createPlayMusicInfo, createPlayMusicInfoList } from '@any-listen/common/tools'

import { songlistDetailAll } from '@/modules/resource/songlist/detail/actions'
import { topSongsDetailAll } from '@/modules/resource/topSongs/detail/actions'
import { settingState } from '@/modules/setting/store/state'
import { setPause } from '@/plugins/player'

import * as commit from './commit'
import { setPlayListMusic, setPlayListMusicUnplayedAll } from './listRemoteAction'
import { setPlayHistoryList } from './playerRemoteAction'
import { playerState } from './state'

export interface OnlineListMetaInfo {
  extensionId: string
  source: string
  [key: string]: unknown
}

export interface PlaylistLoaderDeps {
  setPlayMusicInfo: (info: AnyListen.Player.PlayMusicInfo | null, index?: number | null, historyListIndex?: number) => void
  handlePlay: () => void
}

const getOnlineListAll = async (
  listId: string,
  source: AnyListen.Player.SourceType,
  metaInfo: OnlineListMetaInfo
): Promise<AnyListen.Music.MusicInfo[] | null> => {
  switch (source) {
    case 'songlist':
      return songlistDetailAll(metaInfo.extensionId, metaInfo.source, listId)
    case 'topSongs':
      return topSongsDetailAll(metaInfo.extensionId, metaInfo.source, listId, (metaInfo.date as string | undefined) ?? '')
    default:
      // Sources such as 'search', 'album', or 'local' already provide the complete targetList.
      return null
  }
}

const fetchOnlineListDetailAll = async (
  listId: string,
  source: AnyListen.Player.SourceType,
  metaInfo: OnlineListMetaInfo,
  targetList: AnyListen.Music.MusicInfo[]
) => {
  if (source !== 'songlist' && source !== 'topSongs') return
  const list = await getOnlineListAll(listId, source, metaInfo)
  if (!list) return
  if (playerState.playInfo.listId != listId || playerState.playInfo.source != source) return
  if (list.length == targetList.length && list.every((m, idx) => m.id == targetList[idx].id)) return
  const musicMap = new Map<string, AnyListen.Player.PlayMusicInfo>()
  const newList = playerState.playList.filter((m) => {
    musicMap.set(m.itemId, m)
    return m.playLater
  })
  const newTargetList = list.map((m) => {
    const newInfo = createPlayMusicInfo({
      musicInfo: m,
      listId,
      source: playerState.playInfo.source,
      playLater: false,
      linked: true,
    })
    const info = musicMap.get(newInfo.itemId)
    if (info) newInfo.played = info.played
    return newInfo
  })
  await setPlayListMusic({
    list: [...newList, ...newTargetList],
    listId,
    source: playerState.playInfo.source,
    isSync: true,
  })
}

export function createPlaylistLoader(deps: PlaylistLoaderDeps) {
  const handlePlayList = async (
    listId: string,
    source: AnyListen.Player.SourceType,
    targetList: AnyListen.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    const prevListId = playerState.playInfo.listId
    setPause()
    const targetMusicInfo = targetList[index]
    let targetPlayMusicInfo: AnyListen.Player.PlayMusicInfo | undefined
    if (prevListId == listId) {
      if (playerState.playInfo.isLinkedList) {
        targetPlayMusicInfo = playerState.playList.find((m) => !m.playLater && m.musicInfo.id == targetMusicInfo.id)
        deps.setPlayMusicInfo(targetPlayMusicInfo!, index)
      }
    } else {
      commit.setPlayListId(listId, source)
    }
    let persistPromise: Promise<void> | null = null
    if (targetPlayMusicInfo == null) {
      const newList = createPlayMusicInfoList({
        musicInfos: targetList,
        listId,
        source,
        playLater: false,
      })
      commit.setPlayListMusic(newList)
      commit.setPlayListId(listId, source)
      commit.setIsLinkedList(true)
      persistPromise = setPlayListMusic({ list: newList, listId, source })
      targetPlayMusicInfo = newList.find((m) => m.musicInfo.id == targetMusicInfo.id)
      deps.setPlayMusicInfo(targetPlayMusicInfo!, index)
    } else if (isClianHistory) {
      if (playerState.playList[0]?.playLater) {
        const idx = playerState.playList.findIndex((m) => !m.playLater)
        const trimmedList = playerState.playList.slice(idx)
        commit.setPlayListMusic(trimmedList)
        persistPromise = setPlayListMusic({
          list: trimmedList,
          listId: playerState.playInfo.listId,
          source: playerState.playInfo.source,
        })
      }
    }
    commit.setPlaying(true)
    deps.handlePlay()
    if (persistPromise) await persistPromise
    if (settingState.setting['player.isAutoCleanPlayedList'] || prevListId != listId || isClianHistory) {
      await Promise.all([setPlayListMusicUnplayedAll(), setPlayHistoryList([])])
    }
  }

  /**
   * 播放列表内歌曲
   */
  const playList = async (
    listId: string,
    targetList: AnyListen.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    return handlePlayList(listId, 'local', targetList, index, isClianHistory)
  }

  /**
   * 播放在线列表内歌曲
   */
  const playOnlineList = async (
    listId: string,
    targetList: AnyListen.Music.MusicInfo[],
    index: number,
    source: AnyListen.Player.SourceType,
    metaInfo: OnlineListMetaInfo,
    isClianHistory = false
  ) => {
    await handlePlayList(listId, source, targetList, index, isClianHistory)
    void fetchOnlineListDetailAll(listId, source, metaInfo, targetList).catch(() => {})
  }

  return {
    playList,
    playOnlineList,
  }
}
