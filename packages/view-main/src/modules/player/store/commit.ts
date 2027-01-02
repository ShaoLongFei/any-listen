import { arrPush, formatPlayTime2 } from '@koda/common/utils'

import { entityStore } from '@/stores/entities.svelte'

import { playerEvent } from './event'
import {
  inferQueueOriginFromLegacy,
  toLegacyListIdAndSource,
  type QueueOrigin,
} from './queueOrigin'
import { reorderQueueItems } from './queueReorder'
import {
  buildNextShuffleCycle,
  buildShuffleOrder,
  reconcileShuffleOrder,
} from './shuffleOrder'

export { reorderQueueItems }
import { invalidatePlayListCache, playerState, replacePlayInfoObject } from './state'

type PlayerMusicInfoKeys = keyof Koda.Player.MusicInfo
const musicInfoKeys: PlayerMusicInfoKeys[] = Object.keys(playerState.musicInfo) as PlayerMusicInfoKeys[]

const attachCanonicalEntity = (item: Koda.Player.PlayMusicInfo): Koda.Player.PlayMusicInfo => {
  const canonical = entityStore.upsertTrack(item.musicInfo)
  if (item.musicInfo === canonical) return item
  return {
    ...item,
    musicInfo: canonical,
  }
}

const syncShuffleAfterItemsChange = () => {
  if (!playerState.shuffleOrder) return
  if (!playerState.items.length) {
    playerState.shuffleOrder = []
    return
  }
  playerState.shuffleOrder = reconcileShuffleOrder(
    playerState.shuffleOrder,
    playerState.items,
    playerState.lastMainItemId ?? playerState.currentItemId
  )
}

export const setInited = (inited: boolean) => {
  if (playerState.inited == inited) return
  playerState.inited = inited
  playerEvent.inited(inited)
}

export const setQueueOrigin = (origin: QueueOrigin | null) => {
  playerState.queueOrigin = origin
  if (origin) {
    const legacy = toLegacyListIdAndSource(origin)
    playerState.playInfo.listId = legacy.listId
    playerState.playInfo.source = legacy.source
    playerState.playInfo.isLinkedList = origin.kind === 'library' && origin.linked
    playerEvent.playInfoChanged({
      listId: legacy.listId,
      source: legacy.source,
      isLinkedList: playerState.playInfo.isLinkedList,
    })
  } else {
    playerState.playInfo.listId = null
    playerState.playInfo.source = 'local'
    playerState.playInfo.isLinkedList = false
    playerEvent.playInfoChanged({
      listId: null,
      source: 'local',
      isLinkedList: false,
    })
  }
}

export const initPlayInfo = (playInfo: Koda.Player.PlayInfo, origin?: QueueOrigin | null) => {
  replacePlayInfoObject(playInfo)
  const resolvedOrigin =
    origin !== undefined
      ? origin
      : inferQueueOriginFromLegacy(playInfo.listId, playInfo.source, {
          isLinkedList: playInfo.isLinkedList,
        })
  playerState.queueOrigin = resolvedOrigin
  // Non-library origins must never remain marked as linked library lists.
  if (resolvedOrigin?.kind !== 'library') {
    playerState.playInfo.isLinkedList = false
  }
  playerEvent.playInfoChanged(playerState.playInfo)
}

export const setPlayInfo = (index: number, listId: string) => {
  playerState.playInfo.index = index
  playerState.playInfo.listId = listId
  if (!playerState.queueOrigin || playerState.queueOrigin.kind === 'library') {
    playerState.queueOrigin = inferQueueOriginFromLegacy(listId, playerState.playInfo.source, {
      isLinkedList: playerState.playInfo.isLinkedList,
    })
  }

  playerEvent.playInfoChanged({ index, listId })
}

export const updatePlayIndex = (index: number, historyIndex?: number, lastTrackId?: string | null) => {
  playerState.playInfo.index = index
  const changedInfo: Partial<Koda.Player.PlayInfo> = { index }
  if (historyIndex != null) {
    playerState.playInfo.historyIndex = historyIndex
    changedInfo.historyIndex = historyIndex
  }
  if (lastTrackId !== undefined) {
    playerState.playInfo.lastTrackId = lastTrackId
    changedInfo.lastTrackId = lastTrackId
  }

  playerEvent.playInfoChanged(changedInfo)
}

export const updatePlayHistoryIndex = (historyIndex: number) => {
  playerState.playInfo.historyIndex = historyIndex

  playerEvent.playInfoChanged({ historyIndex })
}

export const setPlayListId = (listId: string | null, source: Koda.Player.SourceType, origin?: QueueOrigin | null) => {
  playerState.playInfo.listId = listId
  playerState.playInfo.source = source
  const existingOrigin = playerState.queueOrigin
  const existingLegacy = existingOrigin ? toLegacyListIdAndSource(existingOrigin) : null
  const preservesExistingOrigin =
    origin === undefined &&
    existingOrigin !== null &&
    existingLegacy !== null &&
    existingLegacy.listId === listId &&
    existingLegacy.source === source

  const resolvedOrigin =
    origin !== undefined
      ? origin
      : preservesExistingOrigin
        ? existingOrigin
        : inferQueueOriginFromLegacy(listId, source, {
            isLinkedList: playerState.playInfo.isLinkedList,
          })
  playerState.queueOrigin = resolvedOrigin
  if (resolvedOrigin && resolvedOrigin.kind !== 'library') {
    playerState.playInfo.isLinkedList = false
  }

  playerEvent.playInfoChanged({ listId, source, isLinkedList: playerState.playInfo.isLinkedList })
}

export const setIsLinkedList = (isLinkedList: boolean) => {
  const effectiveLinked = playerState.queueOrigin?.kind === 'library' ? isLinkedList : false
  playerState.playInfo.isLinkedList = effectiveLinked
  if (playerState.queueOrigin?.kind === 'library') {
    playerState.queueOrigin = {
      ...playerState.queueOrigin,
      linked: effectiveLinked,
    }
  }

  playerEvent.playInfoChanged({ isLinkedList: effectiveLinked })
}

export const setPlayMusicInfo = (info: Koda.Player.PlayMusicInfo | null) => {
  const normalized = info ? attachCanonicalEntity(info) : null
  playerState.playMusicInfo = normalized
  playerState.currentItemId = normalized?.itemId ?? null
  if (normalized && !normalized.playLater) {
    playerState.lastMainItemId = normalized.itemId
  } else if (!normalized) {
    playerState.lastMainItemId = null
  }

  playerEvent.playMusicInfoChanged(normalized ? { ...normalized } : null)
}

export const setPlayerTitle = (title: string | null) => {
  playerState.title = title

  playerEvent.titleChanged(title)
}

export const setMusicInfo = (_musicInfo: Partial<Koda.Player.MusicInfo> | null) => {
  const nextInfo: Partial<Koda.Player.MusicInfo> = _musicInfo ?? {
    id: null,
    pic: null,
    lrc: null,
    tlrc: null,
    rlrc: null,
    awlrc: null,
    rawlrc: null,
    name: '',
    singer: '',
    album: '',
    collect: false,
  }
  const changedInfo: Partial<Koda.Player.MusicInfo> = {}
  const target = playerState.musicInfo as unknown as Record<PlayerMusicInfoKeys, unknown>
  const out = changedInfo as unknown as Record<PlayerMusicInfoKeys, unknown>
  for (const key of musicInfoKeys) {
    const val = nextInfo[key]
    if (val !== undefined) {
      target[key] = val
      out[key] = val
    }
  }

  if (Object.keys(changedInfo).length === 0) return
  playerEvent.musicInfoChanged(changedInfo)
}

export const setPlaying = (playing: boolean) => {
  if (playerState.playing == playing) return
  playerState.playing = playing
  playerState.isPlayedStop &&= false

  playerEvent.playStatusChanged(playing)
}

export const setPlayerPlaying = (playerPlaying: boolean) => {
  playerState.playerPlaying = playerPlaying

  playerEvent.playerPlayStatusChanged(playerPlaying)
}

export const setStatusText = (statusText: string) => {
  playerState.statusText = statusText
  playerEvent.statusTextChanged(statusText)
}

export const setNowPlayTime = (time: number) => {
  const oldProgress = { ...playerState.progress }
  playerState.progress.nowPlayTime = time
  playerState.progress.nowPlayTimeStr = formatPlayTime2(time)
  playerState.progress.progress = playerState.progress.maxPlayTime ? time / playerState.progress.maxPlayTime : 0

  playerEvent.progressChanged({ ...playerState.progress }, oldProgress)
}

export const setMaxPlayTime = (time: number) => {
  // Single duration source: `progress.maxPlayTime` (read by `playInfo.duration` getter).
  playerState.progress.maxPlayTime = time
  playerState.progress.maxPlayTimeStr = formatPlayTime2(time)
  playerState.progress.progress = time ? playerState.progress.nowPlayTime / time : 0

  playerEvent.durationChanged({ ...playerState.progress })
}

export const setProgress = (currentTime: number, totalTime: number) => {
  const oldProgress = { ...playerState.progress }

  playerState.progress.nowPlayTime = currentTime
  playerState.progress.nowPlayTimeStr = formatPlayTime2(currentTime)
  playerState.progress.maxPlayTime = totalTime
  playerState.progress.maxPlayTimeStr = formatPlayTime2(totalTime)
  playerState.progress.progress = totalTime ? playerState.progress.nowPlayTime / totalTime : 0

  playerEvent.durationChanged({ ...playerState.progress })
  playerEvent.progressChanged({ ...playerState.progress }, oldProgress)
}

// ---- Deterministic Shuffle Order ----

export const ensureShuffleOrder = (anchorItemId?: string | null): string[] => {
  const anchor = anchorItemId !== undefined ? anchorItemId : (playerState.lastMainItemId ?? playerState.currentItemId)
  if (!playerState.shuffleOrder || !playerState.shuffleOrder.length) {
    playerState.shuffleOrder = buildShuffleOrder(playerState.items, anchor)
  } else {
    playerState.shuffleOrder = reconcileShuffleOrder(playerState.shuffleOrder, playerState.items, anchor)
  }
  return playerState.shuffleOrder
}

export const resetShuffleOrder = (anchorItemId?: string | null): string[] => {
  const anchor = anchorItemId !== undefined ? anchorItemId : (playerState.lastMainItemId ?? playerState.currentItemId)
  playerState.shuffleOrder = buildShuffleOrder(playerState.items, anchor)
  playerEvent.preparationChanged()
  return playerState.shuffleOrder
}

export const advanceShuffleCycle = (
  anchorFirstItemId?: string | null,
  avoidSecondItemId?: string | null
): string[] => {
  playerState.shuffleOrder = buildNextShuffleCycle(playerState.items, {
    anchorFirstItemId: anchorFirstItemId ?? null,
    avoidSecondItemId: avoidSecondItemId ?? null,
  })
  playerEvent.preparationChanged()
  return playerState.shuffleOrder
}

export const clearShuffleOrder = (): void => {
  playerState.shuffleOrder = null
}

// ---- Explicit upNext / items Queue Mutations ----

export const setQueueBuckets = (
  upNext: readonly Koda.Player.PlayMusicInfo[],
  items: readonly Koda.Player.PlayMusicInfo[]
) => {
  const nextUpNext = upNext.map((item) => attachCanonicalEntity({ ...item, playLater: true }))
  const nextItems = items.map((item) => attachCanonicalEntity({ ...item, playLater: false }))

  playerState.upNext = nextUpNext
  playerState.items = nextItems
  invalidatePlayListCache()
  syncShuffleAfterItemsChange()

  const combined = [...playerState.playList]
  playerEvent.playListMusicOverwrited(combined)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const setPlayListMusic = (list: Koda.Player.PlayMusicInfo[]) => {
  const nextUpNext: Koda.Player.PlayMusicInfo[] = []
  const nextItems: Koda.Player.PlayMusicInfo[] = []

  for (const item of list) {
    const normalized = attachCanonicalEntity(item)
    if (normalized.playLater) {
      nextUpNext.push(normalized)
    } else {
      nextItems.push(normalized)
    }
  }

  playerState.upNext = nextUpNext
  playerState.items = nextItems
  invalidatePlayListCache()
  syncShuffleAfterItemsChange()

  const combined = [...playerState.playList]
  playerEvent.playListMusicOverwrited(combined)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const addUpNextMusic = (position: number, list: readonly Koda.Player.PlayMusicInfo[]) => {
  const normalized = list.map((item) => attachCanonicalEntity({ ...item, playLater: true }))
  const nextUpNext = [...playerState.upNext]
  if (position < 0 || position >= nextUpNext.length) {
    nextUpNext.push(...normalized)
  } else {
    nextUpNext.splice(position, 0, ...normalized)
  }
  playerState.upNext = nextUpNext
  invalidatePlayListCache()

  const combined = [...playerState.playList]
  playerEvent.playListMusicAdded(position, normalized)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const clearUpNext = () => {
  if (!playerState.upNext.length) return
  playerState.upNext = []
  invalidatePlayListCache()

  const combined = [...playerState.playList]
  playerEvent.playListMusicOverwrited(combined)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const addPlayListMusic = (position: number, list: Koda.Player.PlayMusicInfo[]) => {
  const normalized = list.map((item) => attachCanonicalEntity(item))
  const addingUpNext = normalized.filter((item) => item.playLater)
  const addingItems = normalized.filter((item) => !item.playLater)

  if (addingUpNext.length) {
    const nextUpNext = [...playerState.upNext]
    if (position < 0 || position >= nextUpNext.length) {
      nextUpNext.push(...addingUpNext)
    } else {
      nextUpNext.splice(position, 0, ...addingUpNext)
    }
    playerState.upNext = nextUpNext
  }

  if (addingItems.length) {
    const nextItems = [...playerState.items]
    const mainPos = position < 0 ? nextItems.length : Math.max(0, position - playerState.upNext.length)
    if (mainPos >= nextItems.length) {
      nextItems.push(...addingItems)
    } else {
      nextItems.splice(mainPos, 0, ...addingItems)
    }
    playerState.items = nextItems
    syncShuffleAfterItemsChange()
  }

  invalidatePlayListCache()

  const combined = [...playerState.playList]
  playerEvent.playListMusicAdded(position, normalized)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const removePlayListMusic = (ids: string[]) => {
  if (!ids.length) return
  const removeSet = new Set(ids)
  playerState.upNext = playerState.upNext.filter((item) => !removeSet.has(item.itemId))
  playerState.items = playerState.items.filter((item) => !removeSet.has(item.itemId))
  if (playerState.lastMainItemId && removeSet.has(playerState.lastMainItemId)) {
    playerState.lastMainItemId = null
  }
  invalidatePlayListCache()
  syncShuffleAfterItemsChange()

  const combined = [...playerState.playList]
  playerEvent.playListMusicRemoved(ids)
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const updatePlayListMusic = (info: Koda.Player.PlayMusicInfo[]) => {
  const musicMap = new Map<string, Koda.Player.PlayMusicInfo>()
  for (const music of info) {
    entityStore.patchTrack(music.musicInfo, {
      name: music.musicInfo.name,
      singer: music.musicInfo.singer,
      interval: music.musicInfo.interval,
      meta: music.musicInfo.meta,
    })
    musicMap.set(music.itemId, attachCanonicalEntity(music))
  }

  const updateBucket = (bucket: Koda.Player.PlayMusicInfo[]): Koda.Player.PlayMusicInfo[] => {
    let changed = false
    const next = bucket.map((oInfo) => {
      const incoming = musicMap.get(oInfo.itemId)
      if (!incoming) return oInfo
      changed = true
      return {
        ...oInfo,
        musicInfo: incoming.musicInfo,
      }
    })
    return changed ? next : bucket
  }

  playerState.upNext = updateBucket(playerState.upNext)
  playerState.items = updateBucket(playerState.items)
  invalidatePlayListCache()

  playerEvent.playListChanged([...playerState.playList])
}

export const updatePlayListMusicPlayed = (played: boolean, ids: string[]) => {
  if (!ids.length) return
  const idSet = new Set(ids)
  playerState.upNext = playerState.upNext.map((info) => (idSet.has(info.itemId) ? { ...info, played } : info))
  playerState.items = playerState.items.map((info) => (idSet.has(info.itemId) ? { ...info, played } : info))
  invalidatePlayListCache()

  playerEvent.playListChanged([...playerState.playList])
}

export const updatePlayListMusicPlayedAll = (played: boolean) => {
  playerState.upNext = playerState.upNext.map((info) => ({ ...info, played }))
  playerState.items = playerState.items.map((info) => ({ ...info, played }))
  invalidatePlayListCache()

  playerEvent.playListChanged([...playerState.playList])
}

export const updatePlayListMusicPosition = (position: number, ids: string[]) => {
  if (!ids.length) return
  const idSet = new Set(ids)
  const upNextMovingIds = playerState.upNext.filter((item) => idSet.has(item.itemId)).map((item) => item.itemId)
  const itemsMovingIds = playerState.items.filter((item) => idSet.has(item.itemId)).map((item) => item.itemId)

  const prevUpNextLen = playerState.upNext.length

  if (upNextMovingIds.length) {
    const upNextPos = Math.max(0, Math.min(position, playerState.upNext.length - upNextMovingIds.length))
    playerState.upNext = reorderQueueItems(playerState.upNext, upNextPos, upNextMovingIds)
  }

  if (itemsMovingIds.length) {
    const adjustedMainPos = Math.max(0, position - prevUpNextLen)
    playerState.items = reorderQueueItems(playerState.items, adjustedMainPos, itemsMovingIds)
  }

  invalidatePlayListCache()
  const combined = [...playerState.playList]
  playerEvent.playListMusicChanged(combined)
  playerEvent.playListChanged(combined)
}

export const setPlayedStop = (isPlayedStop: boolean) => {
  playerState.isPlayedStop = isPlayedStop
  playerEvent.preparationChanged()
}

export const setDislikeIds = (ids: Set<string>) => {
  playerState.dislikeIds = ids
  playerEvent.preparationChanged()
}

export const setLoadErrorPicUrl = (url: string) => {
  playerState.loadErrorPicUrl = url
}

export const setPlayHistoryList = (list: Koda.IPCPlayer.PlayHistoryListItem[]) => {
  playerState.playHistoryList = list
  playerEvent.playHistoryListOverwrited(list)
  playerEvent.playHistoryListChanged(list)
}

export const addPlayHistoryList = (ids: Koda.IPCPlayer.PlayHistoryListItem[]) => {
  playerState.playHistoryList = arrPush([...playerState.playHistoryList], ids)
  playerEvent.playHistoryListAdded(ids)
  playerEvent.playHistoryListChanged(playerState.playHistoryList)
}

export const removePlayHistoryList = (idxs: number[]) => {
  const sorted = [...idxs].sort((a, b) => b - a)
  const newList = [...playerState.playHistoryList]
  for (const idx of sorted) {
    if (idx >= 0 && idx < newList.length) {
      newList.splice(idx, 1)
    }
  }
  playerState.playHistoryList = newList
  playerEvent.playHistoryListRemoved(sorted)
  playerEvent.playHistoryListChanged(newList)
}

export const setVolume = (volume: number) => {
  playerState.volume = volume
  playerEvent.volumeChanged(volume)
}

export const setVolumeMute = (mute: boolean) => {
  playerState.volumeMute = mute
  playerEvent.volumeMuteChanged(mute)
}

export const setPlaybackRate = (rate: number) => {
  playerState.playbackRate = rate
  playerEvent.playbackRateUpdated(rate)
}
