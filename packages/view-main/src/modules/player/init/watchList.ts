import { createPlayMusicInfo } from '@koda/common/tools'

import { onRelease } from '@/modules/app/shared'
import { hasDislike } from '@/modules/dislikeList/store/actions'
import { dislikeListEvent } from '@/modules/dislikeList/store/event'
import { dislikeListState } from '@/modules/dislikeList/store/state'
import { extensionEvent } from '@/modules/extension/store/event'
import { getListMusics } from '@/modules/musicLibrary/store/actions'
import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
import { onSettingChanged } from '@/modules/setting/shared'
import { settingState } from '@/modules/setting/store/state'
import { createUnsubscriptionSet, generateId, throttle } from '@/shared'
import { entityStore, resolveCanonicalTrackId } from '@/stores/entities.svelte'
import { workers } from '@/worker'

import { onPlayerCreated } from '../shared'
import {
  resetShuffleOrder,
  setDislikeIds,
  setIsLinkedList,
  setMusicInfo,
  setPlayListMusic,
  setPlayMusicInfo,
  skipNext,
  stop,
  updatePlayHistoryIndex,
  updatePlayIndex,
} from '../store/actions'
import { playerEvent } from '../store/event'
import { loadImageUrl, loadMusicLyric } from '../store/playerActions'
import { computeHistoryIndexAfterRemoval } from '../store/queueHistory'
import { isLibraryOrigin, isLinkedLibraryOrigin } from '../store/queueOrigin'
import { peekNextTrack } from '../store/queueNavigation'
import { playerState } from '../store/state'

let syncId = ''

const checkListSync = async (): Promise<boolean> => {
  const origin = playerState.queueOrigin
  if (syncId || !isLibraryOrigin(origin)) return false
  const currentMain = playerState.items
  const targetMusicList = await getListMusics(origin.playlistId)
  if (currentMain.length !== targetMusicList.length) return false
  for (let i = 0; i < currentMain.length; i++) {
    if (currentMain[i].musicInfo.id != targetMusicList[i].id) return false
  }
  return true
}

const checkLinkedAndSync = async () => {
  const origin = playerState.queueOrigin
  if (!isLinkedLibraryOrigin(origin)) return
  const isSynced = await checkListSync()
  if (isSynced) return
  if (origin && origin.kind === 'library') {
    handleListChangeSync([origin.playlistId])
  }
}

const checkLinkedAndApply = () => {
  if (!playerState.inited || syncId) return
  if (!isLibraryOrigin(playerState.queueOrigin)) {
    if (playerState.playInfo.isLinkedList) setIsLinkedList(false)
    return
  }
  void checkListSync().then((isSynced) => {
    if (syncId) return
    setIsLinkedList(isSynced)
  })
}

const changedListIds = new Set<string>()
const throttleListChangeSync = throttle(async () => {
  if (!playerState.inited) return
  const origin = playerState.queueOrigin
  if (!isLinkedLibraryOrigin(origin) || !origin || origin.kind !== 'library') {
    changedListIds.clear()
    syncId = ''
    return
  }
  const targetListId = origin.playlistId
  const isSkip = !changedListIds.has(targetListId)
  changedListIds.clear()
  if (isSkip) {
    syncId = ''
    return
  }

  const preservedUpNext = [...playerState.upNext]
  const curSyncId = syncId
  try {
    const targetMusicList = await getListMusics(targetListId)
    if (curSyncId != syncId) return
    const newMainItems = targetMusicList.map((m) =>
      createPlayMusicInfo({
        musicInfo: m,
        listId: targetListId,
        source: 'local',
        playLater: false,
        linked: true,
      })
    )
    await setPlayListMusic({
      list: [...preservedUpNext, ...newMainItems],
      listId: targetListId,
      source: 'local',
      isSync: true,
    })
  } finally {
    if (curSyncId == syncId) syncId = ''
  }
}, 500)

const handleListChangeSync = (listIds: string[]) => {
  const origin = playerState.queueOrigin
  if (!isLinkedLibraryOrigin(origin) || !origin || origin.kind !== 'library') return

  for (const id of listIds) {
    changedListIds.add(id)
  }
  if (listIds.includes(origin.playlistId)) {
    syncId = generateId()
    throttleListChangeSync()
  }
}

/**
 * Pass lightweight `{ itemId, name, singer }` projection to the dislike Web Worker
 * instead of cloning full `MusicInfo` objects across threads.
 */
const updateDislikeIds = async () => {
  const projection = playerState.playList.map((item) => ({
    itemId: item.itemId,
    name: item.musicInfo.name,
    singer: item.musicInfo.singer,
  }))
  setDislikeIds(
    await workers.main.getDislikeIds(projection, {
      names: dislikeListState.names,
      musicNames: dislikeListState.musicNames,
      singerNames: dislikeListState.singerNames,
    })
  )

  if (playerState.playMusicInfo && hasDislike(playerState.playMusicInfo.musicInfo)) {
    void skipNext()
  }
}

const unregistered = createUnsubscriptionSet()
export const initWatchList = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on(
          'playListMusicChanged',
          throttle(() => {
            let index: number
            if (playerState.playMusicInfo) {
              const id = playerState.playMusicInfo.itemId
              const mid = playerState.playMusicInfo.musicInfo.id
              if (playerState.playMusicInfo.playLater) {
                index = playerState.upNext.findIndex((item) => item.itemId == id)
              } else {
                const mainIdx = playerState.items.findIndex(
                  (item) => item.itemId == id || item.musicInfo.id == mid
                )
                index = mainIdx >= 0 ? playerState.upNext.length + mainIdx : -1
              }
            } else {
              index = -1
            }

            if (index < 0 && playerState.playMusicInfo) {
              if (playerState.playing) {
                void skipNext(true)
              } else {
                stop()
                const next = peekNextTrack(playerState, settingState.setting['player.togglePlayMethod'])
                setPlayMusicInfo(next, null)
              }
            } else if (index != playerState.playInfo.index) {
              updatePlayIndex(index)
            }

            checkLinkedAndApply()
            void updateDislikeIds()
          })
        )
      )

      // Single-write canonical entity sync: reflect active track cover/metadata updates directly in player view
      // without the legacy 4-hop `listMusicPicUpdated -> watchList -> updatePlayListMusic` chain!
      unregistered.add(
        entityStore.onTrackUpdated(({ trackId, track }) => {
          const active = playerState.playMusicInfo
          if (!active) return
          if (resolveCanonicalTrackId(active.musicInfo) !== trackId) return
          const patch: Partial<Koda.Player.MusicInfo> = {}
          if (playerState.musicInfo.name !== track.name) patch.name = track.name
          if (playerState.musicInfo.singer !== track.singer) patch.singer = track.singer
          const album = track.meta.albumName ?? ''
          if (playerState.musicInfo.album !== album) patch.album = album
          if (track.meta.picUrl && playerState.musicInfo.pic !== track.meta.picUrl) {
            patch.pic = track.meta.picUrl
          }
          if (Object.keys(patch).length > 0) {
            setMusicInfo(patch)
          }
        })
      )

      unregistered.add(
        playerEvent.on('playHistoryListOverwrited', (list) => {
          if (playerState.playInfo.historyIndex < 0) return
          if (list.length && list[playerState.playInfo.historyIndex]?.id == playerState.playMusicInfo?.itemId) {
            return
          }
          updatePlayHistoryIndex(-1)
        })
      )

      unregistered.add(
        playerEvent.on('playHistoryListRemoved', (idxs) => {
          const curIdx = playerState.playInfo.historyIndex
          if (curIdx < 0) return
          const nextIdx = computeHistoryIndexAfterRemoval(curIdx, idxs)
          if (nextIdx === curIdx) return
          updatePlayHistoryIndex(nextIdx)
        })
      )

      unregistered.add(
        extensionEvent.on('resourceListUpdated', (list) => {
          if (!playerState.playMusicInfo) return
          if (!playerState.musicInfo.pic && (list.resources.musicPic?.length || list.resources.musicPicSearch?.length)) {
            void loadImageUrl(playerState.playMusicInfo)
          }
          if (!playerState.musicInfo.lrc && (list.resources.musicLyric?.length || list.resources.lyricSearch?.length)) {
            void loadMusicLyric(playerState.playMusicInfo)
          }
        })
      )

      unregistered.add(musicLibraryEvent.on('listMusicChanged', handleListChangeSync))

      unregistered.add(
        musicLibraryEvent.on('listMusicRemovedBefore', (listId, musicIds) => {
          if (!playerState.playMusicInfo || !isLinkedLibraryOrigin(playerState.queueOrigin)) return
          if (!playerState.queueOrigin || playerState.queueOrigin.kind !== 'library') return
          if (listId != playerState.queueOrigin.playlistId || !musicIds.includes(playerState.playMusicInfo.musicInfo.id)) return
          if (playerState.playing) {
            void skipNext(true)
          }
        })
      )

      unregistered.add(
        onSettingChanged('player.togglePlayMethod', (val) => {
          if (val === 'random') {
            resetShuffleOrder()
          }
          if (playerState.playInfo.historyIndex >= 0) updatePlayHistoryIndex(-1)
        })
      )

      unregistered.add(dislikeListEvent.on('updated', updateDislikeIds))

      unregistered.add(
        playerEvent.on('inited', (inited) => {
          if (!inited) return
          void checkLinkedAndSync()
        })
      )
    })
  })
}
