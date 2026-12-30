import type { InitState } from './state'
import { partitionPlayList } from './successors'

type PlayMusicInfo = AnyListen.Player.PlayMusicInfo
type TogglePlayMethod = AnyListen.AppSetting['player.togglePlayMethod']

export interface RandomNextCache {
  info: PlayMusicInfo | null
  historyListIndex: number
  isEnd: boolean
}

export interface QueueNavState {
  playList: InitState['playList']
  playMusicInfo: InitState['playMusicInfo']
  playInfo: InitState['playInfo']
  playHistoryList: InitState['playHistoryList']
  dislikeIds: InitState['dislikeIds']
  isPlayedStop: InitState['isPlayedStop']
  playerPlaying: InitState['playerPlaying']
}

export type QueueNavDecision =
  | { kind: 'play'; info: PlayMusicInfo; historyIndex: number; resetPlayed: boolean; clearPlayedStop?: boolean }
  | { kind: 'stop_after_current' }
  | { kind: 'toggle_stop'; clearPlayedStop?: boolean }
  | { kind: 'idle_end'; clearPlayedStop?: boolean }
  | { kind: 'noop'; clearPlayedStop?: boolean }

const defaultRandomInt = (min: number, max: number): number => Math.floor(Math.random() * (max - min)) + min

export function createRandomNextCache(): RandomNextCache {
  return {
    info: null,
    historyListIndex: -1,
    isEnd: false,
  }
}

export function clearRandomNextCache(cache: RandomNextCache): void {
  if (!cache.info) return
  cache.info = null
  cache.historyListIndex = -1
  cache.isEnd = false
}

const isQueueExhausted = (
  regularList: PlayMusicInfo[],
  playMusicInfo: PlayMusicInfo | null,
  dislikeIds: Set<string>
): boolean =>
  !regularList.length ||
  (regularList.length === 1 &&
    playMusicInfo != null &&
    !playMusicInfo.playLater &&
    dislikeIds.has(playMusicInfo.itemId))

const resolvePlayLaterTarget = (
  playLaterList: PlayMusicInfo[],
  playMusicInfo: PlayMusicInfo | null,
  direction: 'next' | 'prev'
): PlayMusicInfo | null => {
  if (playMusicInfo?.playLater) {
    if (playLaterList.length > 1) {
      let index = playLaterList.findIndex((m) => m.itemId === playMusicInfo.itemId)
      if (index < 0) {
        index = 0
      } else if (direction === 'next') {
        if (++index >= playLaterList.length) index = 0
      } else if (--index < 0) {
        index = playLaterList.length - 1
      }
      return playLaterList[index]
    }
    return null
  }
  return playLaterList.length ? playLaterList[0] : null
}

const findForwardHistoryHit = (state: QueueNavState): { info: PlayMusicInfo; historyIndex: number } | null => {
  if (state.playInfo.historyIndex < 0) return null
  let idx = state.playInfo.historyIndex + 1
  while (idx < state.playHistoryList.length) {
    const targetId = state.playHistoryList[idx].id
    const targetMusicInfo = state.playList.find((m) => m.itemId === targetId)
    if (targetMusicInfo) return { info: targetMusicInfo, historyIndex: idx }
    idx++
  }
  return null
}

const computeNextLinearIndex = (
  state: QueueNavState,
  regularList: PlayMusicInfo[],
  mode: TogglePlayMethod
): number => {
  let nextIndex: number
  if (state.playInfo.lastTrackId) {
    nextIndex = regularList.findIndex((m) => m.musicInfo.id === state.playInfo.lastTrackId)
    if (nextIndex < 0) {
      // playInfo.index points at the full list (with play later & disliked entries), while regularList is filtered.
      nextIndex = regularList.findIndex((m) => m.itemId === state.playMusicInfo?.itemId)
      if (mode === 'listLoop' || mode === 'list') nextIndex -= 1
    }
  } else {
    nextIndex = -1
  }
  switch (mode) {
    case 'listLoop':
      return nextIndex === regularList.length - 1 ? 0 : nextIndex + 1
    case 'list':
      return nextIndex === regularList.length - 1 ? -1 : nextIndex + 1
    case 'singleLoop':
      return nextIndex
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

export function peekNextTrack(
  state: QueueNavState,
  mode: TogglePlayMethod,
  cache: RandomNextCache,
  randomInt: (min: number, max: number) => number = defaultRandomInt
): PlayMusicInfo | null {
  if (state.isPlayedStop) return null
  const [playLaterList, regularList] = partitionPlayList(state.playList, state.playMusicInfo, state.dislikeIds)
  const playLaterTarget = resolvePlayLaterTarget(playLaterList, state.playMusicInfo, 'next')
  if (playLaterTarget) return playLaterTarget

  if (isQueueExhausted(regularList, state.playMusicInfo, state.dislikeIds)) return null

  if (mode === 'random') {
    const historyHit = findForwardHistoryHit(state)
    if (historyHit) {
      cache.info = historyHit.info
      cache.historyListIndex = historyHit.historyIndex
      cache.isEnd = false
      return historyHit.info
    }
    const curItemId = state.playMusicInfo?.itemId
    const unPlayedList = regularList.filter((m) => !m.played && m.itemId !== curItemId)
    let nextPlayMusicInfo: PlayMusicInfo
    let isEnd: boolean
    if (unPlayedList.length) {
      nextPlayMusicInfo = unPlayedList[randomInt(0, unPlayedList.length)]
      isEnd = false
    } else {
      nextPlayMusicInfo = regularList[randomInt(0, regularList.length)]
      isEnd = true
    }
    cache.info = nextPlayMusicInfo
    cache.isEnd = isEnd
    cache.historyListIndex = -1
    return nextPlayMusicInfo
  }

  const nextIndex = computeNextLinearIndex(state, regularList, mode)
  if (nextIndex < 0) return null
  return regularList[nextIndex]
}

export function resolveNextTrack(
  state: QueueNavState,
  opts: {
    mode: TogglePlayMethod
    isAutoSkip: boolean
    audioPrefetch: boolean
    consumePrefetchedRandom?: () => { info: PlayMusicInfo; historyIndex: number; resetPlayed: boolean } | null
    cache: RandomNextCache
    randomInt?: (min: number, max: number) => number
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

  if (opts.audioPrefetch && opts.mode === 'random') {
    const next = opts.consumePrefetchedRandom?.() ?? null
    if (next) {
      return withClear({
        kind: 'play',
        info: next.info,
        historyIndex: next.historyIndex,
        resetPlayed: next.resetPlayed,
      })
    }
    return withClear({ kind: 'toggle_stop' })
  }

  const [playLaterList, regularList] = partitionPlayList(state.playList, state.playMusicInfo, state.dislikeIds)
  const playLaterTarget = resolvePlayLaterTarget(playLaterList, state.playMusicInfo, 'next')
  if (playLaterTarget) {
    return withClear({
      kind: 'play',
      info: playLaterTarget,
      historyIndex: -1,
      resetPlayed: false,
    })
  }

  if (isQueueExhausted(regularList, state.playMusicInfo, state.dislikeIds)) {
    return withClear({ kind: 'toggle_stop' })
  }

  if (opts.mode === 'random') {
    if (opts.cache.info) {
      const { info: nextInfo, isEnd, historyListIndex } = opts.cache
      // Cached peek may become stale if queue entries were removed or disliked before skipping.
      if (state.playList.some((m) => m.itemId === nextInfo.itemId) && !state.dislikeIds.has(nextInfo.itemId)) {
        clearRandomNextCache(opts.cache)
        return withClear({
          kind: 'play',
          info: nextInfo,
          historyIndex: historyListIndex,
          resetPlayed: isEnd,
        })
      }
      clearRandomNextCache(opts.cache)
    }

    const historyHit = findForwardHistoryHit(state)
    if (historyHit) {
      return withClear({
        kind: 'play',
        info: historyHit.info,
        historyIndex: historyHit.historyIndex,
        resetPlayed: false,
      })
    }

    const randomInt = opts.randomInt ?? defaultRandomInt
    const curItemId = state.playMusicInfo?.itemId
    const unPlayedList = regularList.filter((m) => !m.played && m.itemId !== curItemId)
    if (unPlayedList.length) {
      return withClear({
        kind: 'play',
        info: unPlayedList[randomInt(0, unPlayedList.length)],
        historyIndex: -1,
        resetPlayed: false,
      })
    }
    return withClear({
      kind: 'play',
      info: regularList[randomInt(0, regularList.length)],
      historyIndex: -1,
      resetPlayed: true,
    })
  }

  const effectiveMode = upgradeManualMode(opts.mode, opts.isAutoSkip)
  const nextIndex = computeNextLinearIndex(state, regularList, effectiveMode)
  if (nextIndex < 0) {
    return withClear(state.playerPlaying ? { kind: 'noop' } : { kind: 'idle_end' })
  }
  return withClear({
    kind: 'play',
    info: regularList[nextIndex],
    historyIndex: -1,
    resetPlayed: false,
  })
}

export function resolvePrevTrack(
  state: QueueNavState,
  opts: { mode: TogglePlayMethod; isAutoSkip: boolean }
): QueueNavDecision {
  const clearPlayedStop = !opts.isAutoSkip && state.isPlayedStop
  const withClear = <T extends Exclude<QueueNavDecision, { kind: 'stop_after_current' }>>(decision: T): T =>
    clearPlayedStop ? { ...decision, clearPlayedStop: true } : decision

  const [playLaterList, regularList] = partitionPlayList(state.playList, state.playMusicInfo, state.dislikeIds)
  const playLaterTarget = resolvePlayLaterTarget(playLaterList, state.playMusicInfo, 'prev')
  if (playLaterTarget) {
    return withClear({
      kind: 'play',
      info: playLaterTarget,
      historyIndex: -1,
      resetPlayed: false,
    })
  }

  if (isQueueExhausted(regularList, state.playMusicInfo, state.dislikeIds)) {
    return withClear({ kind: 'toggle_stop' })
  }

  if (opts.mode === 'random') {
    if (state.playHistoryList.length) {
      let idx = state.playInfo.historyIndex
      idx = idx >= 0 ? idx - 1 : state.playHistoryList.length - 1
      while (idx >= 0) {
        const targetId = state.playHistoryList[idx].id
        const targetMusicInfo = state.playList.find((m) => m.itemId === targetId)
        if (targetMusicInfo) {
          return withClear({
            kind: 'play',
            info: targetMusicInfo,
            historyIndex: idx,
            resetPlayed: false,
          })
        }
        idx--
      }
    }
    return withClear({ kind: 'noop' })
  }

  const effectiveMode = upgradeManualMode(opts.mode, opts.isAutoSkip)
  let nextIndex: number
  if (state.playInfo.lastTrackId) {
    nextIndex = regularList.findIndex((m) => m.musicInfo.id === state.playInfo.lastTrackId)
    if (state.playMusicInfo?.playLater) {
      if (nextIndex === regularList.length - 1) nextIndex = 0
      else nextIndex += 1
    }
  } else {
    nextIndex = -1
  }

  switch (effectiveMode) {
    case 'listLoop':
    case 'list':
      nextIndex = nextIndex === 0 ? regularList.length - 1 : nextIndex - 1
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
    info: regularList[nextIndex],
    historyIndex: -1,
    resetPlayed: false,
  })
}
