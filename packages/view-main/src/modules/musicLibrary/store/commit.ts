import { LIST_IDS } from '@koda/common/constants'

import { entityStore } from '@/stores/entities.svelte'

import { musicLibraryEvent } from './event'
import { musicLibraryState } from './state'

export const getSubUserLists = (parentId: Koda.List.ParentId): Koda.List.UserListInfo[] => {
  return entityStore.getSubUserLists(parentId)
}

export const userListExist = (id: string): boolean => {
  switch (id) {
    case LIST_IDS.DEFAULT:
    case LIST_IDS.LOVE:
    case LIST_IDS.LAST_PLAYED:
      return true
    default:
      return entityStore.hasPlaylist(id)
  }
}

export const setUserListInited = (inited: boolean) => {
  musicLibraryState.userListInited = inited
  musicLibraryEvent.userListInited()
}

export const initUserLists = (info: Omit<Koda.List.MyAllList, 'lastPlayList'>) => {
  entityStore.setSystemPlaylist(info.loveList)
  entityStore.setSystemPlaylist(info.defaultList)
  entityStore.setUserLists(info.userList)
  const changedSubList = new Set<Koda.List.ParentId>()
  const changedIds = getAllList().map((l) => {
    changedSubList.add(l.parentId)
    return l.id
  })
  musicLibraryEvent.listChanged(changedIds)
  musicLibraryEvent.listSubListChanged(Array.from(changedSubList))
  setUserListInited(true)
}

export const setUserLists = (lists: Koda.List.UserListInfo[]) => {
  return entityStore.setUserLists(lists)
}

export const setMusicList = (listId: string, musicList: Koda.Music.MusicInfo[]) => {
  return entityStore.setPlaylistTracks(listId, musicList)
}

export const getAllList = (): Koda.List.MyListInfo[] => {
  return [
    entityStore.getDefaultList(),
    entityStore.getLoveList(),
    entityStore.getLastPlayList(),
    ...entityStore.getUserLists(),
  ]
}

export const listDataOverwrite = ({ defaultList, loveList, userList }: Koda.List.ListDataFull) => {
  entityStore.clearAllPlaylistTracks()

  const { list: defList, ...defInfo } = defaultList
  setMusicList(LIST_IDS.DEFAULT, defList)
  const { list: lovList, ...lovInfo } = loveList
  setMusicList(LIST_IDS.LOVE, lovList)

  const newUserList = userList.map(({ list, ...listInfo }) => {
    setMusicList(listInfo.id, list)
    return listInfo
  })

  initUserLists({
    defaultList: defInfo,
    loveList: lovInfo,
    userList: newUserList,
  })
  musicLibraryEvent.listMusicChanged(Array.from(entityStore.playlistTrackIds.keys()))
}

export const userListCreate = (info: Koda.List.UserListInfo, position: number) => {
  entityStore.createUserList(info, position)
  musicLibraryEvent.listSubListChanged([info.parentId])
}

export const userListsRemove = (ids: string[]) => {
  const { removedIds, changedSubListIds } = entityStore.removeUserLists(ids)
  for (const id of removedIds) {
    musicLibraryState.listCoverMap.delete(id)
    delete musicLibraryState.fetchingListStatus[id]
    if (musicLibraryState.listPositionInfo) {
      delete musicLibraryState.listPositionInfo[id]
    }
    delete musicLibraryState.waitSavePosInfo[id]
  }

  musicLibraryEvent.listSubListChanged(changedSubListIds)
  musicLibraryEvent.listMusicChanged(removedIds)
}

export const userListsUpdate = (listInfos: Koda.List.MyListInfo[], _sync?: boolean) => {
  if (!listInfos.length) return
  const changedIds: string[] = []
  const changedSubListIds = new Set<Koda.List.ParentId>()
  for (const info of listInfos) {
    entityStore.updatePlaylist(info)
    changedIds.push(info.id)
    changedSubListIds.add(info.parentId)
  }
  musicLibraryEvent.listChanged(changedIds)
  musicLibraryEvent.listSubListChanged(Array.from(changedSubListIds))
}

export const userListMove = (toId: Koda.List.ParentId, position: number, ids: readonly string[]) => {
  const changedSubListIds = entityStore.moveUserLists(toId, position, ids)
  musicLibraryEvent.listSubListChanged(changedSubListIds)
}

export const userListsUpdatePosition = (position: number, ids: readonly string[]) => {
  const changedParents = entityStore.reorderUserLists(position, ids)
  if (!changedParents.length) return
  musicLibraryEvent.listSubListChanged(changedParents)
}

export const listMusicOverwrite = (listId: string, musicInfos: Koda.Music.MusicInfo[]) => {
  const isExist = entityStore.hasPlaylistTracks(listId)
  setMusicList(listId, musicInfos)
  if (isExist) musicLibraryEvent.listMusicChanged([listId])
}

export const listMusicClear = (ids: string[]) => {
  const changedIds: string[] = []
  for (const id of ids) {
    if (entityStore.clearPlaylistTracks(id)) {
      changedIds.push(id)
    }
  }
  if (changedIds.length) musicLibraryEvent.listMusicChanged(changedIds)
}

export const listMusicAdd = (
  id: string,
  musicInfos: Koda.Music.MusicInfo[],
  addMusicLocationType: Koda.AddMusicLocationType
) => {
  const updated = entityStore.addPlaylistTracks(id, musicInfos, addMusicLocationType)
  if (!updated) {
    if (id === entityStore.getLoveList().id) {
      musicLibraryEvent.listMusicChanged([id])
    }
    return
  }

  musicLibraryEvent.listMusicChanged([id])
}

export const listMusicMove = (
  fromId: string,
  toId: string,
  musicInfos: Koda.Music.MusicInfo[],
  addMusicLocationType: Koda.AddMusicLocationType
) => {
  listMusicRemove(
    fromId,
    musicInfos.map((musicInfo) => musicInfo.id)
  )
  listMusicAdd(toId, musicInfos, addMusicLocationType)
}

export const listMusicRemove = (listId: string, ids: string[]) => {
  const updated = entityStore.removePlaylistTracks(listId, ids)
  if (!updated) {
    if (listId === entityStore.getLoveList().id) {
      musicLibraryEvent.listMusicChanged([listId])
    }
    return
  }

  musicLibraryEvent.listMusicChanged([listId])
}

export const listMusicUpdateInfo = (musicInfos: Koda.IPCList.ListActionMusicUpdate) => {
  const updateList = new Map<string, Koda.Music.MusicInfo[]>()
  for (const { id, musicInfo } of musicInfos) {
    const event = entityStore.patchTrack(musicInfo, {
      name: musicInfo.name,
      singer: musicInfo.singer,
      interval: musicInfo.interval,
      meta: musicInfo.meta,
    })
    if (!event || !event.textFieldsChanged) continue

    // Notify EVERY loaded playlist containing this canonical track (eliminating stale copies in sibling playlists).
    const targetListIds = new Set<string>(event.affectedPlaylistIds)
    if (entityStore.hasPlaylistTracks(id)) {
      targetListIds.add(id)
    }
    for (const playlistId of targetListIds) {
      let list = updateList.get(playlistId)
      if (!list) {
        list = []
        updateList.set(playlistId, list)
      }
      if (!list.includes(event.track)) {
        list.push(event.track)
      }
    }
  }
  if (updateList.size > 0) {
    musicLibraryEvent.listMusicUpdated(updateList)
  }
}

export const listMusicUpdatePosition = (listId: string, position: number, ids: string[]) => {
  const updated = entityStore.reorderPlaylistTracks(listId, position, ids)
  if (!updated) {
    if (listId === entityStore.getLoveList().id) {
      musicLibraryEvent.listMusicChanged([listId])
    }
    return
  }

  musicLibraryEvent.listMusicChanged([listId])
}

export const initFetchingListStatus = (ids: string[]) => {
  for (const id of ids) {
    musicLibraryState.fetchingListStatus[id] = true
    musicLibraryEvent.fetchingListStatusUpdated(id, true)
  }
}

export const setFetchingListStatus = (id: string, status: boolean) => {
  musicLibraryState.fetchingListStatus[id] = status
  musicLibraryEvent.fetchingListStatusUpdated(id, status)
}

export const setListCover = (listId: string, cover?: string | null) => {
  musicLibraryState.listCoverMap.set(listId, cover)
  musicLibraryEvent.listCoverUpdated(listId, cover)
}

export const clearListCover = (id?: string) => {
  if (id) {
    musicLibraryState.listCoverMap.delete(id)
  } else {
    musicLibraryState.listCoverMap.clear()
  }
}

export const resetMusicLibraryStore = () => {
  entityStore.clear()
  musicLibraryState.userListInited = false
  musicLibraryState.fetchingListStatus = {}
  musicLibraryState.listCoverMap.clear()
  musicLibraryState.listPositionInfo = null
  musicLibraryState.waitSavePosInfo = {}
}
