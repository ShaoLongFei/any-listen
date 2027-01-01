import { buildShuffleOrder, getShuffleSuccessors } from './shuffleOrder'
import type { InitState } from './state'

type Info = Koda.Player.PlayMusicInfo

export interface Successor {
  readonly info: Info
  readonly historyIndex: number
  readonly wrappedCycle: boolean
}

export type SuccessorPlanState = Pick<
  InitState,
  'upNext' | 'items' | 'shuffleOrder' | 'playMusicInfo' | 'playHistoryList' | 'playInfo' | 'dislikeIds' | 'isPlayedStop'
> & {
  readonly lastMainItemId?: string | null
}

const getEligibleMainItems = (
  items: readonly Info[],
  currentItemId: string | null,
  dislikeIds: ReadonlySet<string>
): Info[] => {
  return items.filter((item) => !dislikeIds.has(item.itemId) || item.itemId === currentItemId)
}

const resolveMainAnchorIndex = (
  eligibleItems: readonly Info[],
  state: Pick<SuccessorPlanState, 'playMusicInfo' | 'playInfo' | 'lastMainItemId'>
): number => {
  if (state.lastMainItemId) {
    const byMainItemId = eligibleItems.findIndex((item) => item.itemId === state.lastMainItemId)
    if (byMainItemId >= 0) return byMainItemId
  }
  if (state.playMusicInfo && !state.playMusicInfo.playLater) {
    const byCurrentItemId = eligibleItems.findIndex((item) => item.itemId === state.playMusicInfo?.itemId)
    if (byCurrentItemId >= 0) return byCurrentItemId
  }
  if (state.playInfo.lastTrackId) {
    const byLegacyTrackId = eligibleItems.findIndex((item) => item.musicInfo.id === state.playInfo.lastTrackId)
    if (byLegacyTrackId >= 0) return byLegacyTrackId
  }
  return -1
}

/**
 * Deterministic successor planner shared by `preparation.ts`, "Up Next" UI preview, and `queueNavigation.ts`.
 * - Drains `upNext` first (zero `partitionPlayList` scans).
 * - In `random` mode, reads forward history first, then walks the single deterministic `shuffleOrder`.
 * - In linear modes, walks `items` from the resolved main anchor (`lastMainItemId` -> `currentItemId` -> `lastTrackId`).
 */
export function planSuccessors(
  state: SuccessorPlanState,
  mode: Koda.AppSetting['player.togglePlayMethod'],
  limit = 3
): Successor[] {
  const result: Successor[] = []
  if (!state.playMusicInfo || state.isPlayedStop || limit <= 0) return result

  const current = state.playMusicInfo
  const upNext = state.upNext
  const upNextIdx = upNext.findIndex((item) => item.itemId === current.itemId)
  const pendingUpNext =
    upNextIdx < 0
      ? upNext
      : [...upNext.slice(upNextIdx + 1), ...upNext.slice(0, upNextIdx)]

  for (const info of pendingUpNext.slice(0, limit)) {
    result.push({ info, historyIndex: -1, wrappedCycle: false })
  }
  if (result.length >= limit) return result

  const eligibleMain = getEligibleMainItems(state.items, current.itemId, state.dislikeIds)
  if (!eligibleMain.length) return result

  if (mode === 'random') {
    const itemsById = new Map<string, Info>()
    for (const item of state.items) {
      itemsById.set(item.itemId, item)
    }

    // 1. Forward history takes precedence when navigating within history.
    let historyCursor = pendingUpNext.length > 0 ? -1 : state.playInfo.historyIndex
    if (historyCursor >= 0) {
      while (result.length < limit && ++historyCursor < state.playHistoryList.length) {
        const targetId = state.playHistoryList[historyCursor].id
        if (state.dislikeIds.has(targetId)) continue
        const found = itemsById.get(targetId)
        if (!found) continue
        result.push({ info: found, historyIndex: historyCursor, wrappedCycle: false })
      }
    }
    if (result.length >= limit) return result

    // 2. Deterministic `shuffleOrder` walk (single source of truth, zero reserved/random divergence).
    const effectiveOrder =
      state.shuffleOrder && state.shuffleOrder.length > 0
        ? state.shuffleOrder
        : buildShuffleOrder(state.items, state.lastMainItemId ?? current.itemId)

    const lastPickedMain = [...result].reverse().find((s) => !s.info.playLater)?.info
    const anchorItemId =
      lastPickedMain?.itemId ??
      (current.playLater ? (state.lastMainItemId ?? null) : current.itemId) ??
      (state.playInfo.lastTrackId
        ? (state.items.find((item) => item.musicInfo.id === state.playInfo.lastTrackId)?.itemId ?? null)
        : null)

    const needed = limit - result.length
    const picks = getShuffleSuccessors(effectiveOrder, itemsById, anchorItemId, state.dislikeIds, needed)
    for (const pick of picks) {
      result.push({
        info: pick.info,
        historyIndex: -1,
        wrappedCycle: pick.wrapped,
      })
    }
    return result
  }

  // Linear modes: list, listLoop, singleLoop, none
  let idx = resolveMainAnchorIndex(eligibleMain, state)
  if (idx < 0 && state.playInfo.lastTrackId && (mode === 'list' || mode === 'listLoop')) {
    idx = -1
  }

  while (result.length < limit) {
    let info: Info | undefined
    if (mode === 'list' || mode === 'listLoop') {
      idx += 1
      if (mode === 'listLoop' && idx >= eligibleMain.length) idx = 0
      info = eligibleMain[idx]
    } else if (mode === 'singleLoop') {
      info = idx >= 0 ? eligibleMain[idx] : undefined
    } else {
      break
    }

    if (!info || state.dislikeIds.has(info.itemId)) break
    result.push({ info, historyIndex: -1, wrappedCycle: false })
    if (mode === 'singleLoop') break
  }

  return result
}
