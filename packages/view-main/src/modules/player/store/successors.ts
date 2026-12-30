import type { InitState } from './state'

type Info = AnyListen.Player.PlayMusicInfo
export interface Successor {
  info: Info
  historyIndex: number
  resetPlayed: boolean
}

/**
 * Partition the queue into play-later items and regular items, excluding
 * disliked entries except the currently playing track.
 */
export function partitionPlayList(
  playList: AnyListen.Player.PlayMusicInfo[],
  playMusicInfo: AnyListen.Player.PlayMusicInfo | null,
  dislikeIds: Set<string>
): readonly [playLaterList: AnyListen.Player.PlayMusicInfo[], regularList: AnyListen.Player.PlayMusicInfo[]] {
  const playLaterList: AnyListen.Player.PlayMusicInfo[] = []
  const regularList: AnyListen.Player.PlayMusicInfo[] = []
  const curId = playMusicInfo?.itemId
  for (const m of playList) {
    if (m.playLater) playLaterList.push(m)
    else if (!dislikeIds.has(m.itemId) || m.itemId === curId) {
      regularList.push(m)
    }
  }
  return [playLaterList, regularList] as const
}

// Model the same removal of consumed play-later entries that the host broadcasts.
export function planSuccessors(
  state: Pick<InitState, 'playList' | 'playMusicInfo' | 'playHistoryList' | 'playInfo' | 'dislikeIds' | 'isPlayedStop'>,
  mode: AnyListen.AppSetting['player.togglePlayMethod'],
  reserved: Successor[] = [],
  limit = 3
): Successor[] {
  const result: Successor[] = []
  if (!state.playMusicInfo || state.isPlayedStop || limit <= 0) return result
  const current = state.playMusicInfo
  const [later, list] = partitionPlayList(state.playList, current, state.dislikeIds)
  const laterIdx = later.findIndex((m) => m.itemId === current.itemId)
  const pending = laterIdx < 0 ? later : [...later.slice(laterIdx + 1), ...later.slice(0, laterIdx)]
  for (const info of pending.slice(0, limit)) result.push({ info, historyIndex: -1, resetPlayed: false })
  if (result.length === limit) return result
  if (!list.length) return result
  let idx = list.findIndex((m) => m.musicInfo.id === state.playInfo.lastTrackId)
  if (idx < 0 && state.playInfo.lastTrackId) {
    idx = list.findIndex((m) => m.itemId === current.itemId)
    if (mode === 'list' || mode === 'listLoop') idx--
  }
  let history = pending.length ? -1 : state.playInfo.historyIndex
  let last = pending.at(-1) ?? current
  const used = new Set(list.filter((m) => m.played).map((m) => m.itemId))
  while (result.length < limit) {
    let info: Info | undefined
    let historyIndex = -1
    let resetPlayed = false
    if (mode === 'random') {
      if (history >= 0) {
        while (++history < state.playHistoryList.length) {
          info = list.find((m) => m.itemId === state.playHistoryList[history].id && !state.dislikeIds.has(m.itemId))
          if (info) {
            historyIndex = history
            break
          }
        }
      }
      if (!info) {
        if (!last.playLater) used.add(last.itemId)
        let pool = list.filter((m) => !used.has(m.itemId) && !state.dislikeIds.has(m.itemId))
        if (!pool.length) {
          used.clear()
          resetPlayed = true
          pool = list.filter((m) => !state.dislikeIds.has(m.itemId))
        }
        const wanted = reserved[result.length]?.info.itemId
        info = pool.find((m) => m.itemId === wanted) ?? pool[Math.floor(Math.random() * pool.length)]
      }
    } else {
      if (mode === 'list' || mode === 'listLoop') idx++
      else if (mode !== 'singleLoop') break
      if (mode === 'listLoop' && idx === list.length) idx = 0
      info = list[idx]
    }
    if (!info || state.dislikeIds.has(info.itemId)) break
    result.push({ info, historyIndex, resetPlayed })
    last = info
    if (mode === 'singleLoop') break
  }
  return result
}
