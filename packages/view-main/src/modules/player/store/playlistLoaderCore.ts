import { createPlayMusicInfo, createPlayMusicInfoList } from '@koda/common/tools'

export interface OnlineListMetaInfo {
  extensionId: string
  source: string
  [key: string]: unknown
}

export interface PlaylistLoaderState {
  playInfo: Pick<Koda.Player.PlayInfo, 'listId' | 'source' | 'isLinkedList'>
  playList: Koda.Player.PlayMusicInfo[]
}

export interface PlaylistLoaderCoreDeps {
  state: PlaylistLoaderState
  setPause: () => void
  setPlayMusicInfo: (info: Koda.Player.PlayMusicInfo | null, index?: number | null, historyListIndex?: number) => void
  handlePlay: () => void
  commitSetPlayListMusic: (list: Koda.Player.PlayMusicInfo[]) => void
  commitSetPlayListId: (listId: string | null, source: Koda.Player.SourceType) => void
  commitSetIsLinkedList: (isLinkedList: boolean) => void
  commitSetPlaying: (playing: boolean) => void
  setPlayListMusic: (data: Koda.IPCPlayer.PlayerActionSet) => Promise<void>
  setPlayListMusicUnplayedAll: () => Promise<void>
  setPlayHistoryList: (list: Koda.IPCPlayer.PlayHistoryListItem[]) => Promise<void>
  isAutoCleanPlayedList: () => boolean
  getSonglistDetailAll: (extensionId: string, source: string, listId: string) => Promise<Koda.Music.MusicInfo[]>
  getTopSongsDetailAll: (
    extensionId: string,
    source: string,
    listId: string,
    date: string
  ) => Promise<Koda.Music.MusicInfo[]>
}

const isPlayListCoveringTarget = (
  playList: Koda.Player.PlayMusicInfo[],
  targetList: Koda.Music.MusicInfo[],
  source: Koda.Player.SourceType
): boolean => {
  const currentRegular = playList.filter((m) => !m.playLater)
  if (currentRegular.length === targetList.length) {
    return currentRegular.every((m, idx) => m.musicInfo.id == targetList[idx].id)
  }
  if ((source === 'songlist' || source === 'topSongs') && currentRegular.length > targetList.length) {
    const existingIds = new Set(currentRegular.map((m) => m.musicInfo.id))
    return targetList.every((m) => existingIds.has(m.id))
  }
  return false
}

export function createPlaylistLoaderCore(deps: PlaylistLoaderCoreDeps) {
  const getOnlineListAll = async (
    listId: string,
    source: Koda.Player.SourceType,
    metaInfo: OnlineListMetaInfo
  ): Promise<Koda.Music.MusicInfo[] | null> => {
    switch (source) {
      case 'songlist':
        return deps.getSonglistDetailAll(metaInfo.extensionId, metaInfo.source, listId)
      case 'topSongs':
        return deps.getTopSongsDetailAll(
          metaInfo.extensionId,
          metaInfo.source,
          listId,
          (metaInfo.date as string | undefined) ?? ''
        )
      default:
        // Sources such as 'search', 'album', or 'local' already provide the complete targetList.
        return null
    }
  }

  const fetchOnlineListDetailAll = async (
    listId: string,
    source: Koda.Player.SourceType,
    metaInfo: OnlineListMetaInfo
  ) => {
    if (source !== 'songlist' && source !== 'topSongs') return
    const list = await getOnlineListAll(listId, source, metaInfo)
    if (!list) return
    if (deps.state.playInfo.listId != listId || deps.state.playInfo.source != source) return
    const currentRegular = deps.state.playList.filter((m) => !m.playLater)
    if (list.length == currentRegular.length && list.every((m, idx) => m.id == currentRegular[idx].musicInfo.id)) return
    const musicMap = new Map<string, Koda.Player.PlayMusicInfo>()
    const newList = deps.state.playList.filter((m) => {
      musicMap.set(m.itemId, m)
      return m.playLater
    })
    const newTargetList = list.map((m) => {
      const newInfo = createPlayMusicInfo({
        musicInfo: m,
        listId,
        source: deps.state.playInfo.source,
        playLater: false,
        linked: true,
      })
      const info = musicMap.get(newInfo.itemId)
      if (info) newInfo.played = info.played
      return newInfo
    })
    await deps.setPlayListMusic({
      list: [...newList, ...newTargetList],
      listId,
      source: deps.state.playInfo.source,
      isSync: true,
    })
  }

  const handlePlayList = async (
    listId: string,
    source: Koda.Player.SourceType,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    const prevListId = deps.state.playInfo.listId
    const prevSource = deps.state.playInfo.source
    const isSameList = prevListId == listId && prevSource == source
    deps.setPause()
    const targetMusicInfo = targetList[index]
    let targetPlayMusicInfo: Koda.Player.PlayMusicInfo | undefined
    if (isSameList) {
      if (deps.state.playInfo.isLinkedList && isPlayListCoveringTarget(deps.state.playList, targetList, source)) {
        targetPlayMusicInfo = deps.state.playList.find((m) => !m.playLater && m.musicInfo.id == targetMusicInfo.id)
      }
    } else {
      deps.commitSetPlayListId(listId, source)
    }
    let persistPromise: Promise<void> | null = null
    if (targetPlayMusicInfo == null) {
      const newList = createPlayMusicInfoList({
        musicInfos: targetList,
        listId,
        source,
        playLater: false,
      })
      deps.commitSetPlayListMusic(newList)
      deps.commitSetPlayListId(listId, source)
      deps.commitSetIsLinkedList(true)
      persistPromise = deps.setPlayListMusic({ list: newList, listId, source })
      targetPlayMusicInfo = newList.find((m) => m.musicInfo.id == targetMusicInfo.id)
      deps.setPlayMusicInfo(targetPlayMusicInfo!, index)
    } else {
      if (isClianHistory && deps.state.playList[0]?.playLater) {
        const idx = deps.state.playList.findIndex((m) => !m.playLater)
        const trimmedList = idx < 0 ? [] : deps.state.playList.slice(idx)
        deps.commitSetPlayListMusic(trimmedList)
        persistPromise = deps.setPlayListMusic({
          list: trimmedList,
          listId: deps.state.playInfo.listId,
          source: deps.state.playInfo.source,
        })
      }
      deps.setPlayMusicInfo(targetPlayMusicInfo, null)
    }
    deps.commitSetPlaying(true)
    deps.handlePlay()
    if (persistPromise) await persistPromise
    if (deps.isAutoCleanPlayedList() || !isSameList || isClianHistory) {
      await Promise.all([deps.setPlayListMusicUnplayedAll(), deps.setPlayHistoryList([])])
    }
  }

  const playList = async (
    listId: string,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    return handlePlayList(listId, 'local', targetList, index, isClianHistory)
  }

  const playOnlineList = async (
    listId: string,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    source: Koda.Player.SourceType,
    metaInfo: OnlineListMetaInfo,
    isClianHistory = false
  ) => {
    await handlePlayList(listId, source, targetList, index, isClianHistory)
    void fetchOnlineListDetailAll(listId, source, metaInfo).catch(() => {})
  }

  return {
    playList,
    playOnlineList,
    fetchOnlineListDetailAll,
  }
}
