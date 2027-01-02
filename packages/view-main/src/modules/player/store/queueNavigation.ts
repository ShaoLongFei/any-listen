import {
  buildShuffleOrder,
  getShufflePredecessor,
  getShuffleSuccessors,
} from './shuffleOrder'
import type { InitState } from './state'

type PlayMusicInfo = Koda.Player.PlayMusicInfo
type TogglePlayMethod = Koda.AppSetting['player.togglePlayMethod']

export interface QueueNavState {
  readonly upNext: InitState['upNext']
  readonly items: InitState['items']
  readonly shuffleOrder: InitState['shuffleOrder']
  readonly playMusicInfo: InitState['playMusicInfo']
  readonly playInfo: InitState['playInfo']
  readonly playHistoryList: InitState['playHistoryList']
  readonly dislikeIds: InitState['dislikeIds']
  readonly isPlayedStop: InitState['isPlayedStop']
  readonly playerPlaying: InitState['playerPlaying']
  readonly lastMainItemId?: string | null
}

export type QueueNavDecision =
  | {
      readonly kind: 'play'
      readonly info: PlayMusicInfo
      readonly historyIndex: number
      readonly wrappedCycle: boolean
      readonly clearPlayedStop?: boolean
    }
  | { readonly kind: 'stop_after_current' }
  | { readonly kind: 'toggle_stop'; readonly clearPlayedStop?: boolean }
  | { readonly kind: 'idle_end'; readonly clearPlayedStop?: boolean }
  | { readonly kind: 'noop'; readonly clearPlayedStop?: boolean }

const getEligibleMainItems = (
  items: readonly PlayMusicInfo[],
  playMusicInfo: PlayMusicInfo | null,
  dislikeIds: ReadonlySet<string>
): PlayMusicInfo[] => {
  const curId = playMusicInfo?.itemId
  return items.filter((item) => !dislikeIds.has(item.itemId) || item.itemId === curId)
}

const isQueueExhausted = (
  eligibleMain: readonly PlayMusicInfo[],
  playMusicInfo: PlayMusicInfo | null,
  dislikeIds: ReadonlySet<string>
): boolean =>
  !eligibleMain.length ||
  (eligibleMain.length === 1 &&
    playMusicInfo != null &&
    !playMusicInfo.playLater &&
    dislikeIds.has(playMusicInfo.itemId))

const resolveUpNextTarget = (
  upNext: readonly PlayMusicInfo[],
  playMusicInfo: PlayMusicInfo | null,
  direction: 'next' | 'prev'
): PlayMusicInfo | null => {
  if (!upNext.length) return null
  if (playMusicInfo?.playLater) {
    if (upNext.length <= 1) return null
    let index = upNext.findIndex((item) => item.itemId === playMusicInfo.itemId)
    if (index < 0) {
      index = 0
    } else if (direction === 'next') {
      index = (index + 1) % upNext.length
    } else {
      index = (index - 1 + upNext.length) % upNext.length
    }
    return upNext[index]
  }
  return upNext[0]
}

const findForwardHistoryHit = (
  state: QueueNavState,
  itemsById: ReadonlyMap<string, PlayMusicInfo>,
  upNextById: ReadonlyMap<string, PlayMusicInfo>
): { readonly info: PlayMusicInfo; readonly historyIndex: number } | null => {
  if (state.playInfo.historyIndex < 0) return null
  let idx = state.playInfo.historyIndex + 1
  while (idx < state.playHistoryList.length) {
    const targetId = state.playHistoryList[idx].id
    const targetMusicInfo = itemsById.get(targetId) ?? upNextById.get(targetId)
    if (targetMusicInfo && !state.dislikeIds.has(targetMusicInfo.itemId)) {
      return { info: targetMusicInfo, historyIndex: idx }
    }
    idx += 1
  }
  return null
}

const resolveMainAnchorIndex = (state: QueueNavState, eligibleMain: readonly PlayMusicInfo[]): number => {
  if (state.lastMainItemId) {
    const byMainId = eligibleMain.findIndex((item) => item.itemId === state.lastMainItemId)
    if (byMainId >= 0) return byMainId
  }
  if (state.playMusicInfo && !state.playMusicInfo.playLater) {
    const byCurrentItemId = eligibleMain.findIndex((item) => item.itemId === state.playMusicInfo?.itemId)
    if (byCurrentItemId >= 0) return byCurrentItemId
  }
  if (state.playInfo.lastTrackId) {
    const byLegacyTrackId = eligibleMain.findIndex((item) => item.musicInfo.id === state.playInfo.lastTrackId)
    if (byLegacyTrackId >= 0) return byLegacyTrackId
  }
  return -1
}

const computeNextLinearIndex = (
  state: QueueNavState,
  eligibleMain: readonly PlayMusicInfo[],
  mode: TogglePlayMethod
): number => {
  const anchorIndex = resolveMainAnchorIndex(state, eligibleMain)
  switch (mode) {
    case 'listLoop':
      return anchorIndex === eligibleMain.length - 1 ? 0 : anchorIndex + 1
    case 'list':
      return anchorIndex === eligibleMain.length - 1 ? -1 : anchorIndex + 1
    case 'singleLoop':
      return anchorIndex
    default:
      return -1
  }
}

const upgradeManualMode = (mode: TogglePlayMethod, isAutoSkip: boolean): TogglePlayMethod => {
  if (isAutoSkip) return mode
  switch (mode) {
    case 'list':
    case 'singleLoop':
    case 'none':
      return 'listLoop'
    default:
      return mode
  }
}

const resolveRandomAnchorItemId = (state: QueueNavState): string | null => {
  if (state.playMusicInfo && !state.playMusicInfo.playLater) {
    return state.playMusicInfo.itemId
  }
  if (state.lastMainItemId) return state.lastMainItemId
  if (state.playInfo.lastTrackId) {
    return state.items.find((item) => item.musicInfo.id === state.playInfo.lastTrackId)?.itemId ?? null
  }
  return null
}

/**
 * Deterministic next-track peek sharing the exact same `upNext` + `shuffleOrder` source of truth
 * as `planSuccessors` and `resolveNextTrack` (zero prediction divergence).
 */
export function peekNextTrack(state: QueueNavState, mode: TogglePlayMethod): PlayMusicInfo | null {
  if (state.isPlayedStop) return null

  const upNextTarget = resolveUpNextTarget(state.upNext, state.playMusicInfo, 'next')
  if (upNextTarget) return upNextTarget

  const eligibleMain = getEligibleMainItems(state.items, state.playMusicInfo, state.dislikeIds)
  if (isQueueExhausted(eligibleMain, state.playMusicInfo, state.dislikeIds)) return null

  if (mode === 'random') {
    const itemsById = new Map<string, PlayMusicInfo>(state.items.map((item) => [item.itemId, item]))
    const upNextById = new Map<string, PlayMusicInfo>(state.upNext.map((item) => [item.itemId, item]))

    const historyHit = findForwardHistoryHit(state, itemsById, upNextById)
    if (historyHit) return historyHit.info

    const anchorItemId = resolveRandomAnchorItemId(state)
    const order =
      state.shuffleOrder && state.shuffleOrder.length > 0
        ? state.shuffleOrder
        : buildShuffleOrder(state.items, anchorItemId)
    const picks = getShuffleSuccessors(order, itemsById, anchorItemId, state.dislikeIds, 1)
    return picks[0]?.info ?? null
  }

  const nextIndex = computeNextLinearIndex(state, eligibleMain, mode)
  if (nextIndex < 0) return null
  return eligibleMain[nextIndex]
}

export function resolveNextTrack(
  state: QueueNavState,
  opts: {
    readonly mode: TogglePlayMethod
    readonly isAutoSkip: boolean
    readonly isErrorSkip?: boolean
  }
): QueueNavDecision {
  let clearPlayedStop = false
  if (opts.isAutoSkip) {
    if (state.isPlayedStop) return { kind: 'stop_after_current' }
  } else if (state.isPlayedStop) {
    clearPlayedStop = true
  }
  const withClear = <T extends Exclude<QueueNavDecision, { kind: 'stop_after_current' }>>(decision: T): T =>
    clearPlayedStop ? { ...decision, clearPlayedStop: true } : decision

  if (opts.isAutoSkip && opts.isErrorSkip && opts.mode === 'singleLoop') {
    return withClear({ kind: 'idle_end' })
  }

  const upNextTarget = resolveUpNextTarget(state.upNext, state.playMusicInfo, 'next')
  if (upNextTarget) {
    return withClear({
      kind: 'play',
      info: upNextTarget,
      historyIndex: -1,
      wrappedCycle: false,
    })
  }

  const eligibleMain = getEligibleMainItems(state.items, state.playMusicInfo, state.dislikeIds)
  if (isQueueExhausted(eligibleMain, state.playMusicInfo, state.dislikeIds)) {
    return withClear({ kind: 'toggle_stop' })
  }

  if (opts.mode === 'random') {
    const itemsById = new Map<string, PlayMusicInfo>(state.items.map((item) => [item.itemId, item]))
    const upNextById = new Map<string, PlayMusicInfo>(state.upNext.map((item) => [item.itemId, item]))

    const historyHit = findForwardHistoryHit(state, itemsById, upNextById)
    if (historyHit) {
      return withClear({
        kind: 'play',
        info: historyHit.info,
        historyIndex: historyHit.historyIndex,
        wrappedCycle: false,
      })
    }

    const anchorItemId = resolveRandomAnchorItemId(state)
    const order =
      state.shuffleOrder && state.shuffleOrder.length > 0
        ? state.shuffleOrder
        : buildShuffleOrder(state.items, anchorItemId)
    const picks = getShuffleSuccessors(order, itemsById, anchorItemId, state.dislikeIds, 1)
    if (!picks.length) {
      return withClear({ kind: 'toggle_stop' })
    }
    return withClear({
      kind: 'play',
      info: picks[0].info,
      historyIndex: -1,
      wrappedCycle: picks[0].wrapped,
    })
  }

  const effectiveMode = upgradeManualMode(opts.mode, opts.isAutoSkip)
  const nextIndex = computeNextLinearIndex(state, eligibleMain, effectiveMode)
  if (nextIndex < 0) {
    return withClear(state.playerPlaying ? { kind: 'noop' } : { kind: 'idle_end' })
  }
  return withClear({
    kind: 'play',
    info: eligibleMain[nextIndex],
    historyIndex: -1,
    wrappedCycle: false,
  })
}

export function resolvePrevTrack(
  state: QueueNavState,
  opts: { readonly mode: TogglePlayMethod; readonly isAutoSkip: boolean }
): QueueNavDecision {
  const clearPlayedStop = !opts.isAutoSkip && state.isPlayedStop
  const withClear = <T extends Exclude<QueueNavDecision, { kind: 'stop_after_current' }>>(decision: T): T =>
    clearPlayedStop ? { ...decision, clearPlayedStop: true } : decision

  const upNextTarget = resolveUpNextTarget(state.upNext, state.playMusicInfo, 'prev')
  if (upNextTarget) {
    return withClear({
      kind: 'play',
      info: upNextTarget,
      historyIndex: -1,
      wrappedCycle: false,
    })
  }

  const eligibleMain = getEligibleMainItems(state.items, state.playMusicInfo, state.dislikeIds)
  if (isQueueExhausted(eligibleMain, state.playMusicInfo, state.dislikeIds)) {
    return withClear({ kind: 'toggle_stop' })
  }

  if (opts.mode === 'random') {
    const itemsById = new Map<string, PlayMusicInfo>(state.items.map((item) => [item.itemId, item]))
    const upNextById = new Map<string, PlayMusicInfo>(state.upNext.map((item) => [item.itemId, item]))

    if (state.playHistoryList.length) {
      let idx = state.playInfo.historyIndex
      idx = idx >= 0 ? idx - 1 : state.playHistoryList.length - 1
      while (idx >= 0) {
        const targetId = state.playHistoryList[idx].id
        const targetMusicInfo = itemsById.get(targetId) ?? upNextById.get(targetId)
        if (targetMusicInfo && !state.dislikeIds.has(targetMusicInfo.itemId)) {
          return withClear({
            kind: 'play',
            info: targetMusicInfo,
            historyIndex: idx,
            wrappedCycle: false,
          })
        }
        idx -= 1
      }
    }

    if (state.shuffleOrder && state.shuffleOrder.length > 0) {
      const prev = getShufflePredecessor(
        state.shuffleOrder,
        itemsById,
        resolveRandomAnchorItemId(state),
        state.dislikeIds
      )
      if (prev) {
        return withClear({
          kind: 'play',
          info: prev,
          historyIndex: -1,
          wrappedCycle: false,
        })
      }
    }

    return withClear({ kind: 'noop' })
  }

  const effectiveMode = upgradeManualMode(opts.mode, opts.isAutoSkip)
  let nextIndex = resolveMainAnchorIndex(state, eligibleMain)
  if (state.playMusicInfo?.playLater && nextIndex >= 0) {
    nextIndex = nextIndex === eligibleMain.length - 1 ? 0 : nextIndex + 1
  }

  switch (effectiveMode) {
    case 'listLoop':
    case 'list':
      nextIndex = nextIndex <= 0 ? eligibleMain.length - 1 : nextIndex - 1
      break
    case 'singleLoop':
      break
    default:
      nextIndex = -1
      break
  }

  if (nextIndex < 0) return withClear({ kind: 'noop' })
  return withClear({
    kind: 'play',
    info: eligibleMain[nextIndex],
    historyIndex: -1,
    wrappedCycle: false,
  })
}
