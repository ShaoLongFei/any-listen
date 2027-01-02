import assert from 'node:assert/strict'
import test from 'node:test'

import {
  peekNextTrack,
  resolveNextTrack,
  resolvePrevTrack,
} from './queueNavigation.ts'

const makeTrack = (itemId, overrides = {}) => ({
  itemId,
  musicInfo: { id: overrides.musicId ?? itemId },
  listId: 'list-1',
  source: 'local',
  playLater: false,
  played: false,
  ...overrides,
})

const makeState = (overrides = {}) => {
  const items = overrides.items ?? ['a', 'b', 'c', 'd'].map((id) => makeTrack(id))
  const upNext = overrides.upNext ?? []
  const playMusicInfo = 'playMusicInfo' in overrides ? overrides.playMusicInfo : items[0] ?? null
  return {
    upNext,
    items,
    shuffleOrder: overrides.shuffleOrder ?? null,
    playMusicInfo,
    lastMainItemId:
      'lastMainItemId' in overrides
        ? overrides.lastMainItemId
        : playMusicInfo && !playMusicInfo.playLater
          ? playMusicInfo.itemId
          : null,
    playInfo: {
      duration: 0,
      index: 0,
      listId: 'list-1',
      source: 'local',
      historyIndex: -1,
      lastTrackId: playMusicInfo?.musicInfo.id ?? null,
      isLinkedList: true,
      ...overrides.playInfo,
    },
    playHistoryList: overrides.playHistoryList ?? [],
    dislikeIds: overrides.dislikeIds ?? new Set(),
    isPlayedStop: overrides.isPlayedStop ?? false,
    playerPlaying: overrides.playerPlaying ?? true,
  }
}

test('explicit upNext bucket wraps around on next/prev and enters upNext[0] from main items', () => {
  const upNext = ['l1', 'l2', 'l3'].map((id) => makeTrack(id, { playLater: true }))
  const items = ['a', 'b'].map((id) => makeTrack(id))

  const nextFromMain = resolveNextTrack(makeState({ upNext, items, playMusicInfo: items[0] }), {
    mode: 'list',
    isAutoSkip: true,
  })
  assert.equal(nextFromMain.kind, 'play')
  assert.equal(nextFromMain.info.itemId, 'l1')
  assert.equal(nextFromMain.historyIndex, -1)
  assert.equal(nextFromMain.wrappedCycle, false)

  const prevFromMain = resolvePrevTrack(makeState({ upNext, items, playMusicInfo: items[1] }), {
    mode: 'list',
    isAutoSkip: false,
  })
  assert.equal(prevFromMain.kind, 'play')
  assert.equal(prevFromMain.info.itemId, 'l1')

  const nextWrap = resolveNextTrack(makeState({ upNext, items, playMusicInfo: upNext[2] }), {
    mode: 'list',
    isAutoSkip: true,
  })
  assert.equal(nextWrap.kind, 'play')
  assert.equal(nextWrap.info.itemId, 'l1')

  const prevWrap = resolvePrevTrack(makeState({ upNext, items, playMusicInfo: upNext[0] }), {
    mode: 'list',
    isAutoSkip: false,
  })
  assert.equal(prevWrap.kind, 'play')
  assert.equal(prevWrap.info.itemId, 'l3')

  const peekWrap = peekNextTrack(makeState({ upNext, items, playMusicInfo: upNext[2] }), 'list')
  assert.equal(peekWrap?.itemId, 'l1')
})

test('single upNext track falls through to main items using lastMainItemId on next and prev', () => {
  const upNext = [makeTrack('l1', { playLater: true })]
  const items = ['a', 'b', 'c'].map((id) => makeTrack(id))

  const next = resolveNextTrack(
    makeState({ upNext, items, playMusicInfo: upNext[0], lastMainItemId: 'a', playInfo: { lastTrackId: 'a' } }),
    { mode: 'listLoop', isAutoSkip: true }
  )
  assert.equal(next.kind, 'play')
  assert.equal(next.info.itemId, 'b')

  const prev = resolvePrevTrack(
    makeState({ upNext, items, playMusicInfo: upNext[0], lastMainItemId: 'a', playInfo: { lastTrackId: 'a' } }),
    { mode: 'listLoop', isAutoSkip: false }
  )
  assert.equal(prev.kind, 'play')
  assert.equal(prev.info.itemId, 'a')
})

test('duplicate musicInfo.id in main items uses itemId anchor (lastMainItemId) without jumping to first duplicate', () => {
  const items = [
    makeTrack('item-1', { musicId: 'dup-song' }),
    makeTrack('item-2', { musicId: 'other' }),
    makeTrack('item-3', { musicId: 'dup-song' }),
    makeTrack('item-4', { musicId: 'after-dup' }),
  ]

  const next = resolveNextTrack(
    makeState({ items, playMusicInfo: items[2], lastMainItemId: 'item-3', playInfo: { lastTrackId: 'dup-song' } }),
    { mode: 'listLoop', isAutoSkip: true }
  )
  assert.equal(next.kind, 'play')
  assert.equal(next.info.itemId, 'item-4')
})

test('isPlayedStop stops on auto skip and clears flag while advancing on manual skip', () => {
  const state = makeState({ isPlayedStop: true })

  assert.equal(peekNextTrack(state, 'list'), null)

  const autoNext = resolveNextTrack(state, { mode: 'list', isAutoSkip: true })
  assert.deepEqual(autoNext, { kind: 'stop_after_current' })

  const manualNext = resolveNextTrack(state, { mode: 'list', isAutoSkip: false })
  assert.equal(manualNext.kind, 'play')
  assert.equal(manualNext.info.itemId, 'b')
  assert.equal(manualNext.clearPlayedStop, true)

  const manualPrev = resolvePrevTrack(state, { mode: 'list', isAutoSkip: false })
  assert.equal(manualPrev.kind, 'play')
  assert.equal(manualPrev.info.itemId, 'd')
  assert.equal(manualPrev.clearPlayedStop, true)
})

test('deterministic shuffleOrder produces identical predictions for peek, resolveNext, and cycle wraparound', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => makeTrack(id))
  const shuffleOrder = ['a', 'd', 'b', 'c']

  const state0 = makeState({ items, playMusicInfo: items[0], shuffleOrder })
  assert.equal(peekNextTrack(state0, 'random')?.itemId, 'd')

  const step1 = resolveNextTrack(state0, { mode: 'random', isAutoSkip: true })
  assert.equal(step1.kind, 'play')
  assert.equal(step1.info.itemId, 'd')
  assert.equal(step1.wrappedCycle, false)

  // Disliked item in shuffleOrder is skipped deterministically
  const dislikedRes = resolveNextTrack(
    makeState({ items, playMusicInfo: items[0], shuffleOrder, dislikeIds: new Set(['d']) }),
    { mode: 'random', isAutoSkip: true }
  )
  assert.equal(dislikedRes.kind, 'play')
  assert.equal(dislikedRes.info.itemId, 'b')

  // At end of shuffleOrder ('c'), wraps back to index 0 ('a') with wrappedCycle = true
  const wrapRes = resolveNextTrack(
    makeState({ items, playMusicInfo: items[2], shuffleOrder }),
    { mode: 'random', isAutoSkip: true }
  )
  assert.equal(wrapRes.kind, 'play')
  assert.equal(wrapRes.info.itemId, 'a')
  assert.equal(wrapRes.wrappedCycle, true)
})

test('random mode honors forward/backward history and falls back to shuffleOrder predecessor', () => {
  const items = ['a', 'b', 'c'].map((id) => makeTrack(id))
  const shuffleOrder = ['a', 'c', 'b']

  const historyState = makeState({
    items,
    shuffleOrder,
    playMusicInfo: items[0],
    playHistoryList: [
      { id: 'a', time: 1 },
      { id: 'missing', time: 2 },
      { id: 'b', time: 3 },
    ],
    playInfo: { historyIndex: 0 },
  })
  assert.equal(peekNextTrack(historyState, 'random')?.itemId, 'b')

  const forwardRes = resolveNextTrack(historyState, { mode: 'random', isAutoSkip: true })
  assert.equal(forwardRes.kind, 'play')
  assert.equal(forwardRes.info.itemId, 'b')
  assert.equal(forwardRes.historyIndex, 2)

  const prevHist = resolvePrevTrack(
    makeState({
      items,
      shuffleOrder,
      playMusicInfo: items[2],
      playHistoryList: [
        { id: 'a', time: 1 },
        { id: 'gone', time: 2 },
        { id: 'c', time: 3 },
      ],
      playInfo: { historyIndex: 2 },
    }),
    { mode: 'random', isAutoSkip: false }
  )
  assert.equal(prevHist.kind, 'play')
  assert.equal(prevHist.info.itemId, 'a')
  assert.equal(prevHist.historyIndex, 0)

  // With no history, prev steps backward through shuffleOrder deterministically
  const prevShuffle = resolvePrevTrack(
    makeState({ items, shuffleOrder, playMusicInfo: items[2], playHistoryList: [] }),
    { mode: 'random', isAutoSkip: false }
  )
  assert.equal(prevShuffle.kind, 'play')
  assert.equal(prevShuffle.info.itemId, 'a')
})

test('list, listLoop, singleLoop, and none honor mode on auto skip and upgrade to listLoop on manual skip', () => {
  const items = ['a', 'b', 'c'].map((id) => makeTrack(id))

  const endIdle = resolveNextTrack(makeState({ items, playMusicInfo: items[2], playerPlaying: false }), {
    mode: 'list',
    isAutoSkip: true,
  })
  assert.deepEqual(endIdle, { kind: 'idle_end' })

  const endPlaying = resolveNextTrack(makeState({ items, playMusicInfo: items[2], playerPlaying: true }), {
    mode: 'list',
    isAutoSkip: true,
  })
  assert.deepEqual(endPlaying, { kind: 'noop' })

  const manualListWrap = resolveNextTrack(makeState({ items, playMusicInfo: items[2] }), {
    mode: 'list',
    isAutoSkip: false,
  })
  assert.equal(manualListWrap.kind, 'play')
  assert.equal(manualListWrap.info.itemId, 'a')

  const autoSingle = resolveNextTrack(makeState({ items, playMusicInfo: items[1] }), {
    mode: 'singleLoop',
    isAutoSkip: true,
  })
  assert.equal(autoSingle.kind, 'play')
  assert.equal(autoSingle.info.itemId, 'b')

  const manualSingleNext = resolveNextTrack(makeState({ items, playMusicInfo: items[1] }), {
    mode: 'singleLoop',
    isAutoSkip: false,
  })
  assert.equal(manualSingleNext.kind, 'play')
  assert.equal(manualSingleNext.info.itemId, 'c')

  const manualSinglePrev = resolvePrevTrack(makeState({ items, playMusicInfo: items[0] }), {
    mode: 'singleLoop',
    isAutoSkip: false,
  })
  assert.equal(manualSinglePrev.kind, 'play')
  assert.equal(manualSinglePrev.info.itemId, 'c')

  const autoNone = resolveNextTrack(makeState({ items, playMusicInfo: items[1], playerPlaying: false }), {
    mode: 'none',
    isAutoSkip: true,
  })
  assert.deepEqual(autoNone, { kind: 'idle_end' })

  const manualNone = resolveNextTrack(makeState({ items, playMusicInfo: items[1] }), {
    mode: 'none',
    isAutoSkip: false,
  })
  assert.equal(manualNone.kind, 'play')
  assert.equal(manualNone.info.itemId, 'c')

  const loopNext = resolveNextTrack(makeState({ items, playMusicInfo: items[2] }), {
    mode: 'listLoop',
    isAutoSkip: true,
  })
  assert.equal(loopNext.kind, 'play')
  assert.equal(loopNext.info.itemId, 'a')
})

test('single remaining disliked track triggers toggle_stop on peek, next, and prev', () => {
  const only = makeTrack('a')
  const state = makeState({ items: [only], playMusicInfo: only, dislikeIds: new Set(['a']) })

  assert.equal(peekNextTrack(state, 'listLoop'), null)
  assert.deepEqual(resolveNextTrack(state, { mode: 'listLoop', isAutoSkip: true }), { kind: 'toggle_stop' })
  assert.deepEqual(resolvePrevTrack(state, { mode: 'listLoop', isAutoSkip: false }), { kind: 'toggle_stop' })
})

test('singleLoop auto error-skip returns idle_end instead of endlessly re-selecting the failing track', () => {
  const items = ['a', 'b'].map((id) => makeTrack(id))
  const state = makeState({ items, playMusicInfo: items[0], playerPlaying: false })

  const normalReplay = resolveNextTrack(state, { mode: 'singleLoop', isAutoSkip: true })
  assert.equal(normalReplay.kind, 'play')
  assert.equal(normalReplay.info.itemId, 'a')

  const errorSkip = resolveNextTrack(state, { mode: 'singleLoop', isAutoSkip: true, isErrorSkip: true })
  assert.deepEqual(errorSkip, { kind: 'idle_end' })
})
