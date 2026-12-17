/* eslint-disable @typescript-eslint/naming-convention */
import { arrPush, arrPushByPosition } from '@any-listen/common/utils'

import { getDbScopedState } from '../../db'
import {
  clearList,
  deleteInfo,
  inertInfo,
  overrideList,
  queryList,
  updateInfo,
  updatePlayedInfo,
  updatePositionInfo,
} from './dbHelper'
import type { ListMusicInfo, PlayedInfo } from './statements'

const STATE_KEY = Symbol('playListState')
interface PlayListState {
  playList: AnyListen.Player.PlayMusicInfo[] | null
  rawPoss: Map<string, number>
}
const getState = () =>
  getDbScopedState<PlayListState>(STATE_KEY, () => ({
    playList: null,
    rawPoss: new Map<string, number>(),
  }))

const sourceMap: Record<number, AnyListen.Player.SourceType> = {
  0: 'local',
  1: 'songlist',
  2: 'topSongs',
  3: 'search',
  4: 'album',
}
const sourceMapReverse = Object.fromEntries(Object.entries(sourceMap).map(([k, v]) => [v, Number(k)])) as Record<
  AnyListen.Player.SourceType,
  number
>

const toDBList = (list: AnyListen.Player.PlayMusicInfo[], offset = 0): ListMusicInfo[] => {
  return list.map((info, index) => {
    return {
      ...info.musicInfo,
      is_local: Number(info.musicInfo.isLocal),
      meta: JSON.stringify(info.musicInfo.meta),

      item_id: info.itemId,
      list_id: info.listId,
      played: Number(info.played),
      play_later: Number(info.playLater),
      position: offset + index,

      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      source: sourceMapReverse[info.source] ?? 0,
    }
  })
}

const rebuildPosInfo = (
  state: PlayListState,
  list: Array<{
    item_id: string
    position: number
  }>
) => {
  state.rawPoss.clear()
  for (const info of list) state.rawPoss.set(info.item_id, info.position)
}

const initListInfo = (force = false): PlayListState => {
  const state = getState()
  if (state.playList && !force) return state
  const list = queryList().sort((a, b) => a.position - b.position)
  state.playList = []
  state.rawPoss.clear()
  for (const info of list) {
    const { item_id, position, list_id, source, play_later, played, is_local, meta, ...mInfo } = info
    state.rawPoss.set(item_id, position)
    state.playList.push({
      musicInfo: {
        ...mInfo,
        isLocal: is_local == 1,
        meta: JSON.parse(meta),
      },
      itemId: item_id,
      listId: list_id,
      source: sourceMap[source] ?? 'local',
      played: played == 1,
      playLater: play_later == 1,
    })
  }
  return state
}

/**
 * 获取播放列表
 * @param id 歌曲id
 * @returns 播放列表
 */
export const getPlayList = (): AnyListen.Player.PlayMusicInfo[] => {
  return initListInfo().playList!
}

/**
 * 覆盖播放列表
 */
export const playListOverride = (newList: AnyListen.Player.PlayMusicInfo[]) => {
  const state = getState()
  const list = toDBList(newList)
  overrideList(list)
  state.playList = newList
  rebuildPosInfo(state, list)
}

/**
 * 批量添加歌曲
 * @param position 位置
 * @param list 信息
 */
export const playListAdd = (position: number, list: AnyListen.Player.PlayMusicInfo[]) => {
  const state = initListInfo()
  if (position < 0 || position >= state.playList!.length) {
    const pos = state.playList!.length ? (state.rawPoss.get(state.playList!.at(-1)!.itemId) ?? state.playList!.length) + 1 : 0
    const newLists: ListMusicInfo[] = toDBList(list, pos)
    inertInfo(newLists)
    state.playList = arrPush(state.playList!, list)
    for (const info of newLists) state.rawPoss.set(info.item_id, info.position)
  } else {
    const newUserLists = toDBList([...state.playList!])
    arrPushByPosition(newUserLists, toDBList(list, 0), position)
    newUserLists.forEach((l, index) => {
      l.position = index
    })
    overrideList(newUserLists)
    arrPushByPosition(state.playList!, list, position)
    rebuildPosInfo(state, newUserLists)
  }
}

/**
 * 批量删除
 * @param ids ids
 */
export const playListRemove = (ids: string[]) => {
  const state = initListInfo()
  deleteInfo(ids)
  state.playList = state.playList!.filter((l) => !ids.includes(l.itemId))
  for (const id of ids) state.rawPoss.delete(id)
}

/**
 * 批量更新歌曲信息
 * @param list 信息
 */
export const playListUpdate = (info: AnyListen.Player.PlayMusicInfo[]) => {
  const state = initListInfo()
  const musicMap = new Map<string, AnyListen.Player.PlayMusicInfo>()
  for (const music of info) musicMap.set(music.itemId, music)
  const updateInfos: AnyListen.Player.PlayMusicInfo[] = []
  const infos = state.playList!.filter((i) => {
    const update = musicMap.has(i.itemId)
    if (update) updateInfos.push(i)
    return update
  })
  if (!infos.length) return
  const dbList: ListMusicInfo[] = toDBList(updateInfos, 0)
  updateInfo(dbList)
  for (const oInfo of infos) {
    const nextInfo = musicMap.get(oInfo.itemId)!
    oInfo.musicInfo.name = nextInfo.musicInfo.name
    oInfo.musicInfo.singer = nextInfo.musicInfo.singer
    oInfo.musicInfo.isLocal = nextInfo.musicInfo.isLocal
    oInfo.musicInfo.interval = nextInfo.musicInfo.interval
    oInfo.musicInfo.meta = nextInfo.musicInfo.meta
  }
}

/**
 * 批量更新播放状态
 * @param position 位置
 * @param ids ids
 */
export const playListUpdatePlayed = (played: boolean, ids: string[]) => {
  const state = initListInfo()
  const dbPlayed = Number(played)
  updatePlayedInfo(ids.map((id) => ({ item_id: id, played: dbPlayed })))
  for (const info of state.playList!) {
    if (ids.includes(info.itemId)) info.played = played
  }
}

/**
 * 批量更新播放状态
 * @param position 位置
 * @param ids ids
 */
export const playListUpdatePlayedAll = (played: boolean) => {
  const state = initListInfo()
  const dbPlayed = Number(played)
  let update = false
  const dbList: PlayedInfo[] = []
  for (const info of state.playList!) {
    if (info.played == played) continue
    update ||= true
    dbList.push({ item_id: info.itemId, played: dbPlayed })
  }
  if (!update) return
  updatePlayedInfo(dbList)
  for (const info of state.playList!) {
    info.played = played
  }
}

/**
 * 批量更新位置
 * @param position 位置
 * @param ids ids
 */
export const playListUpdatePosition = (position: number, ids: string[]) => {
  const state = initListInfo()
  const newList = [...state.playList!]

  const updateInfos: AnyListen.Player.PlayMusicInfo[] = []

  for (let i = newList.length - 1; i >= 0; i--) {
    if (ids.includes(newList[i].itemId)) {
      const list = newList.splice(i, 1)[0]
      updateInfos.push(list)
    }
  }
  position = Math.min(newList.length, position)

  arrPushByPosition(newList, updateInfos, position)
  const posList = newList.map((l, i) => ({ item_id: l.itemId, position: i }))
  updatePositionInfo(posList)
  state.playList = newList
  rebuildPosInfo(state, posList)
}

/**
 * 清空播放列表
 */
export const playListClear = () => {
  const state = getState()
  if (!state.playList?.length) return
  clearList()
  state.playList = []
  state.rawPoss.clear()
}
