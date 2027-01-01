import { showNotify } from '@/components/apis/notify'
import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { generateIdSimple, throttle } from '@/shared'
import { entityStore } from '@/stores/entities.svelte'

import * as commit from './commit'
import { musicLibraryEvent } from './event'
import {
  addListMusics as addListMusicsFromRemote,
  checkListExistMusic as checkListExistMusicFromRemote,
  createUserList as createUserListFromRemote,
  getAllList as getAllListFromRemote,
  getListMusics as getListMusicsFromRemote,
  getListScrollPosition as getListScrollPositionRemote,
  getMusicExistListIds as getMusicExistListIdsFromRemote,
  moveListMusics as moveListMusicsFromRemote,
  removeListMusics as removeListMusicsFromRemote,
  saveListScrollPosition as saveListScrollPositionRemote,
  updateListMusics as updateListMusicsFromRemote,
  updateUserList as updateUserListFromRemote,
  updateUserListPosition as updateUserListPositionFromRemote,
  getListCover as getListCoverRemote,
} from './listRemoteActions'
import { musicLibraryState } from './state'

export { getSubUserLists, setFetchingListStatus, setUserListInited, userListExist, clearListCover, setListCover } from './commit'
export {
  removeUserList,
  syncUserList,
  updateListMusicsPosition,
  getListPrevSelectId,
  saveListPrevSelectId,
} from './listRemoteActions'

/**
 * 获取所有列表
 */
export const getAllList = async () => {
  const userLists = await getUserLists()
  // console.log(userLists)

  return userLists
}

/**
 * 获取用户列表
 * @returns 所有用户列表
 */
export const getUserLists = async () => {
  if (musicLibraryState.userListInited) return commit.getAllList()
  const allList = await getAllListFromRemote()
  console.log(allList)
  commit.initUserLists(allList)
  // commit.initFetchingListStatus(fetchingIds)
  return commit.getAllList()
}

export const createUserList = async (position: number, info: Koda.List.UserListInfo) => {
  switch (info.type) {
    case 'general': {
      const listInfo: Koda.List.GeneralListInfo = {
        id: generateIdSimple(),
        type: info.type,
        name: info.name,
        // TODO
        parentId: null,
        meta: {
          ...info.meta,
          createTime: Date.now(),
          playCount: 0,
          songCount: 0,
          posTime: Date.now(),
          updateTime: Date.now(),
        },
      }
      await createUserListFromRemote({
        position,
        listInfos: [listInfo],
      })
      return listInfo.id
    }
    case 'online': {
      const listInfo = {
        id: generateIdSimple(),
        type: info.type,
        name: info.name,
        parentId: null,
        meta: {
          ...info.meta,
          createTime: Date.now(),
          playCount: 0,
          songCount: 0,
          posTime: Date.now(),
          updateTime: Date.now(),
        },
      }
      await createUserListFromRemote({
        position,
        listInfos: [listInfo],
      })
      return listInfo.id
    }
  }
}

export const updateUserList = async (info: Koda.List.UserListInfo) => {
  const targetList = musicLibraryState.userLists.find((l) => l.id === info.id)
  if (!targetList) return
  switch (targetList.type) {
    case 'general':
      await updateUserListFromRemote({
        lists: [
          {
            ...targetList,
            name: info.name,
            meta: {
              ...targetList.meta,
              pic: info.meta.pic,
              desc: info.meta.desc,
              updateTime: Date.now(),
            },
          },
        ],
      })
      break
    case 'online': {
      const listInfo = {
        ...targetList,
        name: info.name,
        meta: {
          ...targetList.meta,
          ...info.meta,
          updateTime: Date.now(),
        },
      }
      await updateUserListFromRemote({ lists: [listInfo] })
      break
    }
  }
}

export const updateUserListPosition = async (id: string, position: number) => {
  return updateUserListPositionFromRemote({ ids: [id], position })
}

export const addListMusics = async (id: string, musicInfos: Koda.Music.MusicInfo[]) => {
  return addListMusicsFromRemote({ id, musicInfos, addMusicLocationType: settingState.setting['list.addMusicLocationType'] })
}

export const moveListMusics = async (fromId: string, toId: string, musicInfos: Koda.Music.MusicInfo[]) => {
  return moveListMusicsFromRemote({
    fromId,
    toId,
    musicInfos,
    addMusicLocationType: settingState.setting['list.addMusicLocationType'],
  }).catch((err: Error) => {
    showNotify(i18n.t('lists__music_move_failed', { err: err.message }))
    throw err
  })
}

export const removeListMusics = async (listId: string, ids: string[]) => {
  musicLibraryEvent.listMusicRemovedBefore(listId, ids)
  return removeListMusicsFromRemote({ listId, ids }).catch((err: Error) => {
    showNotify(i18n.t('lists__music_remove_failed', { err: err.message }))
    throw err
  })
}

export const updateListMusic = async (listId: string, musicInfo: Koda.Music.MusicInfo) => {
  return updateListMusicsFromRemote([{ id: listId, musicInfo }]).catch((err: Error) => {
    showNotify(i18n.t('lists__music_update_failed', { err: err.message }))
    throw err
  })
}

const getListMusicsFromRemotePromiseMap = new Map<string, Promise<Koda.Music.MusicInfo[]>>()
const handleGetListMusicsFromRemote = async (listId: string): Promise<Koda.Music.MusicInfo[]> => {
  if (getListMusicsFromRemotePromiseMap.has(listId)) return getListMusicsFromRemotePromiseMap.get(listId)!
  const promise = getListMusicsFromRemote(listId).finally(() => {
    getListMusicsFromRemotePromiseMap.delete(listId)
  })
  getListMusicsFromRemotePromiseMap.set(listId, promise)
  return promise
}
/**
 * 获取列表内的歌曲
 * @param listId
 * @param forceUpdate 是否强制更新
 */
export const getListMusics = async (listId: string | null, forceUpdate = false): Promise<Koda.Music.MusicInfo[]> => {
  if (!listId) return []
  if (!forceUpdate && entityStore.hasPlaylistTracks(listId)) return entityStore.getPlaylistTracks(listId)
  const list = await handleGetListMusicsFromRemote(listId).catch((err: Error) => {
    showNotify(i18n.t('lists__music_load_failed', { err: err.message }))
    throw err
  })
  return commit.setMusicList(listId, list)
}

/**
 * 获取列表内的歌曲
 * @param listId
 */
export const getListMusicsSync = (listId: string | null): Koda.Music.MusicInfo[] => {
  if (!listId) return []
  return entityStore.hasPlaylistTracks(listId) ? entityStore.getPlaylistTracks(listId) : []
}

/**
 * 检查音乐是否存在列表中
 * @param listId
 * @param musicInfoId
 */
export const checkListExistMusic = async (listId: string, musicInfoId: string): Promise<boolean> => {
  return checkListExistMusicFromRemote(listId, musicInfoId)
}

/**
 * 获取所有存在该音乐的列表id
 * @param musicInfoId
 */
export const getMusicExistListIds = async (musicInfoId: string): Promise<string[]> => {
  return getMusicExistListIdsFromRemote(musicInfoId)
}

const initListScrollPositionData = async () => {
  if (musicLibraryState.listPositionInfo) return
  // eslint-disable-next-line require-atomic-updates
  musicLibraryState.listPositionInfo = await getListScrollPositionRemote()
}
const saveListPositionThrottle = throttle(() => {
  for (const [id, pos] of Object.entries(musicLibraryState.waitSavePosInfo)) {
    void saveListScrollPositionRemote(id, pos)
  }
  musicLibraryState.waitSavePosInfo = {}
}, 500)
export const getListScrollPosition = async (listId: string) => {
  await initListScrollPositionData()
  return musicLibraryState.listPositionInfo?.[listId] ?? 0
}
export const saveListScrollPosition = async (listId: string, pos: number) => {
  await initListScrollPositionData()
  if (musicLibraryState.listPositionInfo) {
    musicLibraryState.listPositionInfo[listId] = pos
  }
  musicLibraryState.waitSavePosInfo[listId] = pos
  saveListPositionThrottle()
}

const listCoverPromiseMap = new Map<string, Promise<void>>()
export const initListCover = async (id: string) => {
  if (listCoverPromiseMap.has(id)) return
  const promise = getListCoverRemote(id)
    .then((url) => {
      commit.setListCover(id, url)
      listCoverPromiseMap.delete(id)
    })
    .catch(() => {
      listCoverPromiseMap.delete(id)
    })
  listCoverPromiseMap.set(id, promise)
}
