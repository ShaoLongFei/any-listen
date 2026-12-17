import { LIST_IDS } from '@any-listen/common/constants'
import { arrPush, throttle, getRandom } from '@any-listen/common/utils'

import { getSettings } from '../../common'
import { getCurrentAccountScope, runInAccountScope } from '../../common/accountScope'
import { getDeviceId } from '../../common/deviceId'
import {
  parseRemoteMusicInfoMetadata,
  sortRemoteUserList,
  syncOnlineUserList,
  syncRemoteUserList,
  syncAllRemoteUserList,
  syncAllOnlineUserList,
} from '../../modules/extension'
import { workers } from '../worker'
import { proxyCallback, type DBSeriveTypes } from '../worker/utils'
import { initMusicListEvent, musicListEvent } from './event'
import {
  handleAddMusics,
  initLocalListProvider,
  parseLocalMusicInfoMetadata,
  sortLocalListMusics,
  syncLocalList,
} from './localListProvider'

let dbService: DBSeriveTypes
const scrollInfos = new Map<string, Map<string, number>>()
const saveScrollInfoThrottles = new Map<string, () => void>()
let getScrollInfo: () => Promise<AnyListen.List.ListPositionInfo>
let saveScrollInfo: (scrollInfo: AnyListen.List.ListPositionInfo) => Promise<void>

export const initMusicList = async (
  _dbService: DBSeriveTypes,
  _getScrollInfo: typeof getScrollInfo,
  _saveScrollInfo: typeof saveScrollInfo
) => {
  dbService = _dbService
  initMusicListEvent(_dbService)
  getScrollInfo = _getScrollInfo
  saveScrollInfo = _saveScrollInfo
  await initLocalListProvider()
}

export const getAllUserLists = async () => {
  return dbService.getAllUserLists()
}

export const getListMusics = async (listId: string) => {
  return dbService.getListMusics(listId)
}

const MAX_ACCOUNT_SCOPES = 64
const touchScopeMap = <V>(map: Map<string, V>, scope: string, value: V) => {
  map.delete(scope)
  map.set(scope, value)
  while (map.size > MAX_ACCOUNT_SCOPES) {
    const oldest = map.keys().next().value
    if (!oldest) break
    map.delete(oldest)
  }
}

const cacheListCoversMap = new Map<string, Map<string, string | null | undefined>>()
const getCacheListCovers = () => {
  const scope = getCurrentAccountScope()
  let map = cacheListCoversMap.get(scope)
  if (!map) {
    map = new Map()
  }
  touchScopeMap(cacheListCoversMap, scope, map)
  return map
}
export const getListsCover = async (
  ids: string[],
  getMusicPic: (params: {
    musicInfo: AnyListen.Music.MusicInfo
    listId: string
    isRefresh?: boolean
  }) => Promise<{ url: string | null | undefined }>
): Promise<Record<string, string | undefined | null>> => {
  const cacheListCovers = getCacheListCovers()
  const emptyCoverListIds: string[] = []
  const covers: Record<string, string | undefined | null> = {}
  for (const id of ids) {
    if (cacheListCovers.has(id)) {
      covers[id] = cacheListCovers.get(id)
      continue
    }
    emptyCoverListIds.push(id)
  }
  if (emptyCoverListIds.length) {
    const listMusics = await workers.dbService.getListsFirstMusics(emptyCoverListIds)
    const coverPromises = listMusics.map<Promise<[string, string | null | undefined]>>(async (musics, index) => {
      const listId = emptyCoverListIds[index]
      if (!musics.length) return [listId, null] as const
      return getMusicPic({ musicInfo: musics[0], listId })
        .then((picInfo) => {
          return [listId, picInfo.url] satisfies [string, string | null | undefined]
        })
        .catch(() => {
          return [listId, null] satisfies [string, string | null | undefined]
        })
    })
    const coversResult = await Promise.all(coverPromises)
    for (const [listId, pic] of coversResult) {
      covers[listId] = pic
      cacheListCovers.set(listId, pic)
    }
  }

  return covers
}
export const clearListCoverCache = (id?: string) => {
  const cacheListCovers = getCacheListCovers()
  if (id) {
    cacheListCovers.delete(id)
  } else {
    cacheListCovers.clear()
  }
}

export const getMusicExistListIds = async (musicId: string) => {
  return dbService.getMusicExistListIds(musicId)
}

export const checkListExistMusic = async (listId: string, musicId: string) => {
  return dbService.checkListExistMusic(listId, musicId)
}

const initScrollInfo = async (scope: string): Promise<Map<string, number>> => {
  let info = scrollInfos.get(scope)
  if (!info) {
    const loaded = await runInAccountScope(scope, () => getScrollInfo())
    info = new Map(Object.entries(loaded))
  }
  touchScopeMap(scrollInfos, scope, info)
  return info
}
const triggerSaveListScrollInfo = (scope: string) => {
  let throttled = saveScrollInfoThrottles.get(scope)
  if (!throttled) {
    throttled = throttle(() => {
      const info = scrollInfos.get(scope)
      if (!info) return
      void runInAccountScope(scope, () => saveScrollInfo(Object.fromEntries(info)))
    }, 500)
    saveScrollInfoThrottles.set(scope, throttled)
  }
  throttled()
}
export const getListScrollInfo = async () => {
  const scope = getCurrentAccountScope()
  const scrollInfo = await initScrollInfo(scope)
  return Object.fromEntries(scrollInfo)
}
export const saveListScrollPosition = async (id: string, position: number) => {
  const scope = getCurrentAccountScope()
  const scrollInfo = await initScrollInfo(scope)
  scrollInfo.set(id, position)
  triggerSaveListScrollInfo(scope)
}
const removeListScrollInfo = async (ids: string[]) => {
  const scope = getCurrentAccountScope()
  const scrollInfo = await initScrollInfo(scope)
  for (const id of ids) scrollInfo.delete(id)
  triggerSaveListScrollInfo(scope)
}
const overrideListScrollInfo = async (ids: string[]) => {
  const scope = getCurrentAccountScope()
  const scrollInfo = await initScrollInfo(scope)
  for (const id of scrollInfo.keys()) {
    if (ids.includes(id)) continue
    scrollInfo.delete(id)
  }
  triggerSaveListScrollInfo(scope)
}

const waitUpdateListIdsMap = new Map<string, Set<string>>()
const updateSongCountThrottles = new Map<string, () => void>()
const updateSongCount = async (listIds: string[]) => {
  const scope = getCurrentAccountScope()
  let waitSet = waitUpdateListIdsMap.get(scope)
  if (!waitSet) {
    waitSet = new Set()
    waitUpdateListIdsMap.set(scope, waitSet)
  }
  for (const id of listIds) waitSet.add(id)
  let throttled = updateSongCountThrottles.get(scope)
  if (!throttled) {
    throttled = throttle(async () => {
      await runInAccountScope(scope, async () => {
        const set = waitUpdateListIdsMap.get(scope)
        if (!set || !set.size) return
        const updatedLists: AnyListen.List.MyListInfo[] = []
        const listIds = Array.from(set)
        set.clear()
        const targetLists = await dbService.getListInfos(listIds)
        for (const targetList of targetLists) {
          if (targetList) updatedLists.push(targetList)
        }
        if (updatedLists.length) {
          void musicListEvent.listAction({ action: 'list_update', data: { lists: updatedLists, sync: true } })
        }
      })
    }, 500)
    updateSongCountThrottles.set(scope, throttled)
  }
  throttled()
}
export const sendMusicListAction = async (action: AnyListen.IPCList.ActionList) => {
  await musicListEvent.listAction(action)
  switch (action.action) {
    case 'list_music_overwrite':
      void updateSongCount([action.data.listId])
      break
    case 'list_music_add':
      void updateSongCount([action.data.id])
      break
    case 'list_music_move':
      void updateSongCount([action.data.toId, action.data.fromId])
      break
    case 'list_music_remove':
      void updateSongCount([action.data.listId])
      break
    case 'list_music_clear':
      void updateSongCount(action.data)
      break
    case 'list_data_overwrite': {
      const ids = [LIST_IDS.DEFAULT, LIST_IDS.LOVE, ...action.data.userList.map((l) => l.id)]
      void updateSongCount(ids)
      void overrideListScrollInfo(ids)
      break
    }
    case 'list_remove':
      void removeListScrollInfo(action.data)
      break
    default:
  }
}

export const updateMusicPic = async (listId: string, musicInfo: AnyListen.Music.MusicInfo) => {
  await musicListEvent.list_music_update_pic(listId, musicInfo)
}

// export const updateMusicPicIfNeeded = ({ listId, source, musicInfo }: AnyListen.IPCMusic.GetMusicPicInfo, picUrl: string) => {
//   if (!listId || !picUrl || musicInfo.meta.picUrl == picUrl) return
//   musicInfo.meta.picUrl = picUrl
//   void updateMusicPic(listId, musicInfo)
// }

export const updateMusicBaseInfo = async (listId: string, musicInfos: AnyListen.Music.MusicInfo[]) => {
  await musicListEvent.list_music_base_info_update(listId, musicInfos)
}

export const onMusicListAction = (listAction: (action: AnyListen.IPCList.ActionList) => Promise<void>): (() => void) => {
  musicListEvent.on('listAction', listAction)
  return () => {
    musicListEvent.off('listAction', listAction)
  }
}

const updateMusicPosition = async (listId: string, ids: string[]) => {
  const musicInfos = await workers.dbService.getListMusics(listId)
  const musicIds = new Set(musicInfos.map((m) => m.id))
  ids = ids.filter((id) => musicIds.has(id))
  await sendMusicListAction({
    action: 'list_music_update_position',
    data: { ids, listId, position: getSettings()['list.addMusicLocationType'] === 'top' ? 0 : musicInfos.length - 1 },
  })
}

const addFolderMusicTasks = new Map<string, () => void>()
export const addFolderMusics = async (listId: string, filePaths: string[], onEnd: (errorMessage?: string | null) => void) => {
  let parsePromise = Promise.resolve(0)
  let files: string[] = []
  const onFilesProxy = proxyCallback(async (paths: string[]) => {
    arrPush(files, paths)
    parsePromise = handleAddMusics(listId, paths, true)
    await parsePromise
  })
  const onEndProxy = proxyCallback((canceled: boolean) => {
    addFolderMusicTasks.delete(listId)
    void parsePromise.finally(() => {
      void updateMusicPosition(listId, files)
      if (canceled) onEnd(null)
      else onEnd()
      onFilesProxy.releaseProxy()
      onEndProxy.releaseProxy()
    })
  })
  const id = await workers.utilService.scanFolderMusics(filePaths, onFilesProxy, onEndProxy)
  addFolderMusicTasks.set(listId, () => {
    void workers.utilService.stopFolderMusicsScan(id)
    onFilesProxy.releaseProxy()
    onEndProxy.releaseProxy()
  })
  return listId
}
export const cancelAddFolderMusics = async (taskId: string) => {
  const cancel = addFolderMusicTasks.get(taskId)
  if (!cancel) return
  cancel()
}
export const getScanTaksIds = async () => {
  return Array.from(addFolderMusicTasks.keys())
}

export const syncUserList = async (id: string) => {
  const userLists = (await workers.dbService.getAllUserLists()).userList
  const targetList = userLists.find((l) => l.id === id)
  if (!targetList) throw new Error('list not found')
  switch (targetList.type) {
    case 'local':
      if (targetList.meta.deviceId !== getDeviceId()) {
        throw new Error('can not sync local list of other device')
      }
      return syncLocalList(targetList)
    case 'remote':
      return syncRemoteUserList(targetList)
    case 'online':
      return syncOnlineUserList(targetList)
    default:
      console.log('not sync list', targetList)
      throw new Error('not supported list type')
  }
}

export const runSyncUserListTask = () => {
  const now = new Date()
  const next = new Date(now)
  next.setHours(getRandom(11, 12), getRandom(0, 59), getRandom(0, 59), getRandom(0, 999))
  if (next.getTime() - now.getTime() <= 1800_000) next.setDate(next.getDate() + 1)
  const nextDelay = next.getTime() - now.getTime()

  setTimeout(() => {
    syncAllRemoteUserList()
    syncAllOnlineUserList()

    runSyncUserListTask()
  }, nextDelay)
}

export const parseMusicMetadata = async (listId: string, musicInfo: AnyListen.Music.MusicInfo) => {
  const userLists = (await workers.dbService.getAllUserLists()).userList
  const targetList = userLists.find((l) => l.id === listId)

  if (musicInfo.isLocal) {
    if (targetList?.type === 'local' && targetList.meta.deviceId !== getDeviceId()) return null
    return parseLocalMusicInfoMetadata(musicInfo)
  }
  return parseRemoteMusicInfoMetadata(musicInfo)
}

export const sortListMusics = async (
  id: string,
  list: AnyListen.Music.MusicInfo[],
  type: AnyListen.List.SortFileType
): Promise<string[]> => {
  const userLists = (await workers.dbService.getAllUserLists()).userList
  const targetList = userLists.find((l) => l.id === id)
  if (!targetList) throw new Error('list not found')
  switch (targetList.type) {
    case 'local':
      if (targetList.meta.deviceId !== getDeviceId()) {
        throw new Error('can not sync local list of other device')
      }
      return sortLocalListMusics(targetList, list as AnyListen.Music.MusicInfoLocal[], type)
    case 'remote':
      return sortRemoteUserList(targetList, list as AnyListen.Music.MusicInfoOnline[], type)
    default:
      console.log('not sync list', targetList)
      throw new Error('not supported list type')
  }
}

export { musicListEvent }
