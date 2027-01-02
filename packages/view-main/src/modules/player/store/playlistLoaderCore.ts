import { createPlayMusicInfo, createPlayMusicInfoList } from '@koda/common/tools'
import { buildTrackIdFromMusicInfo } from '@koda/common/trackId'

import {
  inferQueueOriginFromLegacy,
  isSameQueueOrigin,
  toLegacyListIdAndSource,
  type QueueOrigin,
} from './queueOrigin'

export interface OnlineListMetaInfo {
  extensionId: string
  source: string
  date?: string
  query?: string
  artist?: string
  page?: number
  [key: string]: unknown
}

export interface PlaylistLoaderState {
  playInfo: Pick<Koda.Player.PlayInfo, 'listId' | 'source' | 'isLinkedList'>
  playList: Koda.Player.PlayMusicInfo[]
  upNext?: Koda.Player.PlayMusicInfo[]
  items?: Koda.Player.PlayMusicInfo[]
  queueOrigin?: QueueOrigin | null
}

export interface PlaylistLoaderCoreDeps {
  state: PlaylistLoaderState
  setPause: () => void
  setPlayMusicInfo: (info: Koda.Player.PlayMusicInfo | null, index?: number | null, historyListIndex?: number) => void
  handlePlay: () => void
  commitSetPlayListMusic: (list: Koda.Player.PlayMusicInfo[]) => void
  commitSetPlayListId: (listId: string | null, source: Koda.Player.SourceType, origin?: QueueOrigin | null) => void
  commitSetIsLinkedList: (isLinkedList: boolean) => void
  commitSetPlaying: (playing: boolean) => void
  commitResetShuffleOrder?: (anchorItemId?: string | null) => void
  setPlayListMusic: (data: Koda.IPCPlayer.PlayerActionSet) => Promise<void>
  setPlayListMusicUnplayedAll?: () => Promise<void>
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

const getUpNextBucket = (state: PlaylistLoaderState): Koda.Player.PlayMusicInfo[] => {
  if (state.upNext) return state.upNext
  return state.playList.filter((m) => m.playLater)
}

const getMainItemsBucket = (state: PlaylistLoaderState): Koda.Player.PlayMusicInfo[] => {
  if (state.items) return state.items
  return state.playList.filter((m) => !m.playLater)
}

const resolveTrackKey = (musicInfo: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): string => {
  try {
    return buildTrackIdFromMusicInfo(musicInfo)
  } catch {
    return musicInfo.id
  }
}

const isSameTrack = (
  a: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>,
  b: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>
): boolean => resolveTrackKey(a) === resolveTrackKey(b)

const isMainItemsCoveringTarget = (
  currentMain: readonly Koda.Player.PlayMusicInfo[],
  targetList: readonly Koda.Music.MusicInfo[],
  source: Koda.Player.SourceType
): boolean => {
  if (currentMain.length === targetList.length) {
    return currentMain.every((m, idx) => isSameTrack(m.musicInfo, targetList[idx]))
  }
  if ((source === 'songlist' || source === 'topSongs') && currentMain.length > targetList.length) {
    const existingIds = new Set(currentMain.map((m) => resolveTrackKey(m.musicInfo)))
    return targetList.every((m) => existingIds.has(resolveTrackKey(m)))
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
          metaInfo.date ?? ''
        )
      default:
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
    const currentMain = getMainItemsBucket(deps.state)
    if (list.length == currentMain.length && list.every((m, idx) => isSameTrack(m, currentMain[idx].musicInfo))) return

    const existingUpNext = getUpNextBucket(deps.state)
    const newTargetList = list.map((m) =>
      createPlayMusicInfo({
        musicInfo: m,
        listId,
        source: deps.state.playInfo.source,
        playLater: false,
        linked: true,
      })
    )
    await deps.setPlayListMusic({
      list: [...existingUpNext, ...newTargetList],
      listId,
      source: deps.state.playInfo.source,
      isSync: true,
      ...(deps.state.queueOrigin ? { origin: deps.state.queueOrigin as unknown as Record<string, unknown> } : {}),
    })
  }

  const handlePlayQueue = async (
    origin: QueueOrigin,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    const legacy = toLegacyListIdAndSource(origin)
    const listId = legacy.listId ?? ''
    const source = legacy.source

    const prevOrigin =
      deps.state.queueOrigin ??
      inferQueueOriginFromLegacy(deps.state.playInfo.listId, deps.state.playInfo.source, {
        isLinkedList: deps.state.playInfo.isLinkedList,
      })
    const isSameList =
      deps.state.queueOrigin !== undefined
        ? isSameQueueOrigin(prevOrigin, origin)
        : deps.state.playInfo.listId == listId && deps.state.playInfo.source == source

    deps.setPause()
    const targetMusicInfo = targetList[index]
    const currentMain = getMainItemsBucket(deps.state)
    const currentUpNext = getUpNextBucket(deps.state)
    let targetPlayMusicInfo: Koda.Player.PlayMusicInfo | undefined

    const canReuseQueue =
      origin.kind === 'library'
        ? deps.state.playInfo.isLinkedList
        : origin.kind === 'online_playlist' || origin.kind === 'chart'

    if (isSameList) {
      if (canReuseQueue && isMainItemsCoveringTarget(currentMain, targetList, source)) {
        targetPlayMusicInfo = currentMain.find((m) => isSameTrack(m.musicInfo, targetMusicInfo))
        if (
          targetPlayMusicInfo &&
          ((prevOrigin.kind === 'online_playlist' && !prevOrigin.platform) ||
            (prevOrigin.kind === 'chart' && !prevOrigin.platform))
        ) {
          deps.commitSetPlayListId(legacy.listId, source, origin)
        }
      }
    } else {
      deps.commitSetPlayListId(legacy.listId, source, origin)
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
      deps.commitSetPlayListId(legacy.listId, source, origin)
      deps.commitSetIsLinkedList(origin.kind === 'library' ? origin.linked : false)
      persistPromise = deps.setPlayListMusic({
        list: newList,
        listId: legacy.listId,
        source,
        origin: origin as unknown as Record<string, unknown>,
      })
      targetPlayMusicInfo = newList.find((m) => isSameTrack(m.musicInfo, targetMusicInfo))
      deps.setPlayMusicInfo(targetPlayMusicInfo!, index)
    } else {
      if (isClianHistory && currentUpNext.length > 0) {
        // Physically clear `upNext` bucket without assuming `[0..k)` layout on a flat array.
        const trimmedList = [...currentMain]
        deps.commitSetPlayListMusic(trimmedList)
        persistPromise = deps.setPlayListMusic({
          list: trimmedList,
          listId: deps.state.playInfo.listId,
          source: deps.state.playInfo.source,
          origin: origin as unknown as Record<string, unknown>,
        })
      }
      deps.setPlayMusicInfo(targetPlayMusicInfo, null)
    }

    deps.commitSetPlaying(true)
    deps.handlePlay()
    if (persistPromise) await persistPromise
    if (deps.isAutoCleanPlayedList() || !isSameList || isClianHistory) {
      deps.commitResetShuffleOrder?.(targetPlayMusicInfo?.itemId ?? null)
      const tasks: Array<Promise<void>> = [deps.setPlayHistoryList([])]
      if (deps.setPlayListMusicUnplayedAll) {
        tasks.push(deps.setPlayListMusicUnplayedAll())
      }
      await Promise.all(tasks)
    }
  }

  const playQueueWithOrigin = async (
    origin: QueueOrigin,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    return handlePlayQueue(origin, targetList, index, isClianHistory)
  }

  const playList = async (
    listId: string,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    isClianHistory = false
  ) => {
    const origin = inferQueueOriginFromLegacy(listId, 'local', { isLinkedList: true })
    return handlePlayQueue(origin, targetList, index, isClianHistory)
  }

  const playOnlineList = async (
    listId: string,
    targetList: Koda.Music.MusicInfo[],
    index: number,
    source: Koda.Player.SourceType,
    metaInfo: OnlineListMetaInfo,
    isClianHistory = false
  ) => {
    let origin: QueueOrigin
    if (source === 'songlist') {
      origin = {
        kind: 'online_playlist',
        platform: metaInfo.source,
        listId,
        extensionId: metaInfo.extensionId,
      }
    } else if (source === 'topSongs') {
      origin = {
        kind: 'chart',
        platform: metaInfo.source,
        boardId: listId,
        extensionId: metaInfo.extensionId,
        ...(metaInfo.date ? { date: metaInfo.date } : {}),
      }
    } else if (source === 'search') {
      origin = inferQueueOriginFromLegacy(listId, 'search', {
        platform: metaInfo.source,
        extensionId: metaInfo.extensionId,
      })
      if (origin.kind === 'search' && metaInfo.query) {
        origin = {
          ...origin,
          query: metaInfo.query,
          platform: metaInfo.source,
          extensionId: metaInfo.extensionId,
          ...(metaInfo.artist ? { artist: metaInfo.artist } : {}),
          ...(metaInfo.page != null ? { page: metaInfo.page } : {}),
        }
      }
    } else {
      origin = inferQueueOriginFromLegacy(listId, source, {
        platform: metaInfo.source,
        extensionId: metaInfo.extensionId,
      })
    }

    await handlePlayQueue(origin, targetList, index, isClianHistory)
    void fetchOnlineListDetailAll(listId, source, metaInfo).catch(() => {})
  }

  return {
    playQueueWithOrigin,
    playList,
    playOnlineList,
    fetchOnlineListDetailAll,
  }
}
