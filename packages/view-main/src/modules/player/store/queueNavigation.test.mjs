import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearRandomNextCache,
  createRandomNextCache,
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
  const playList = overrides.playList ?? ['a', 'b', 'c', 'd'].map((id) => makeTrack(id))
  const playMusicInfo = 'playMusicInfo' in overrides ? overrides.playMusicInfo : playList[0] ?? null
  return {
    playList,
    playMusicInfo,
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

test('playLater wraps around on resolveNextTrack and resolvePrevTrack, and enters playLater[0] from regular track', () => {
  const later = ['l1', 'l2', 'l3'].map((id) => makeTrack(id, { playLater: true }))
  const regular = ['a', 'b'].map((id) => makeTrack(id))
  const playList = [...later, ...regular]
  const cache = createRandomNextCache()

  const nextFromRegular = resolveNextTrack(
    makeState({ playList, playMusicInfo: regular[0] }),
    { mode: 'list', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(nextFromRegular.kind, 'play')
  assert.equal(nextFromRegular.info.itemId, 'l1')
  assert.equal(nextFromRegular.historyIndex, -1)
  assert.equal(nextFromRegular.resetPlayed, false)

  const prevFromRegular = resolvePrevTrack(
    makeState({ playList, playMusicInfo: regular[1] }),
    { mode: 'list', isAutoSkip: false }
  )
  assert.equal(prevFromRegular.kind, 'play')
  assert.equal(prevFromRegular.info.itemId, 'l1')

  const nextWrap = resolveNextTrack(
    makeState({ playList, playMusicInfo: later[2] }),
    { mode: 'list', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(nextWrap.kind, 'play')
  assert.equal(nextWrap.info.itemId, 'l1')

  const prevWrap = resolvePrevTrack(
    makeState({ playList, playMusicInfo: later[0] }),
    { mode: 'list', isAutoSkip: false }
  )
  assert.equal(prevWrap.kind, 'play')
  assert.equal(prevWrap.info.itemId, 'l3')

  const peekWrap = peekNextTrack(makeState({ playList, playMusicInfo: later[2] }), 'list', cache)
  assert.equal(peekWrap?.itemId, 'l1')
})

test('single playLater track falls through to regular list on next and prev', () => {
  const later = [makeTrack('l1', { playLater: true })]
  const regular = ['a', 'b', 'c'].map((id) => makeTrack(id))
  const playList = [...later, ...regular]
  const cache = createRandomNextCache()

  const next = resolveNextTrack(
    makeState({ playList, playMusicInfo: later[0], playInfo: { lastTrackId: 'a' } }),
    { mode: 'listLoop', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(next.kind, 'play')
  assert.equal(next.info.itemId, 'b')

  const prev = resolvePrevTrack(
    makeState({ playList, playMusicInfo: later[0], playInfo: { lastTrackId: 'a' } }),
    { mode: 'listLoop', isAutoSkip: false }
  )
  assert.equal(prev.kind, 'play')
  assert.equal(prev.info.itemId, 'a')
})

test('isPlayedStop stops on auto skip and clears flag while advancing on manual skip', () => {
  const state = makeState({ isPlayedStop: true })
  const cache = createRandomNextCache()

  assert.equal(peekNextTrack(state, 'list', cache), null)

  const autoNext = resolveNextTrack(state, {
    mode: 'list',
    isAutoSkip: true,
    audioPrefetch: false,
    cache,
  })
  assert.deepEqual(autoNext, { kind: 'stop_after_current' })

  const manualNext = resolveNextTrack(state, {
    mode: 'list',
    isAutoSkip: false,
    audioPrefetch: false,
    cache,
  })
  assert.equal(manualNext.kind, 'play')
  assert.equal(manualNext.info.itemId, 'b')
  assert.equal(manualNext.clearPlayedStop, true)

  const manualPrev = resolvePrevTrack(state, { mode: 'list', isAutoSkip: false })
  assert.equal(manualPrev.kind, 'play')
  assert.equal(manualPrev.info.itemId, 'd')
  assert.equal(manualPrev.clearPlayedStop, true)
})

test('random peek populates cache; resolve consumes valid cache and repicks when removed or disliked', () => {
  const playList = ['a', 'b', 'c', 'd'].map((id) => makeTrack(id))
  const state = makeState({ playList, playMusicInfo: playList[0] })
  const cache = createRandomNextCache()

  const peeked = peekNextTrack(state, 'random', cache, () => 1) // unplayed ['b','c','d'] -> 'c'
  assert.equal(peeked?.itemId, 'c')
  assert.equal(cache.info?.itemId, 'c')
  assert.equal(cache.historyListIndex, -1)
  assert.equal(cache.isEnd, false)

  const consumed = resolveNextTrack(state, {
    mode: 'random',
    isAutoSkip: true,
    audioPrefetch: false,
    cache,
    randomInt: () => 0,
  })
  assert.equal(consumed.kind, 'play')
  assert.equal(consumed.info.itemId, 'c')
  assert.equal(consumed.resetPlayed, false)
  assert.equal(cache.info, null)

  // Cache becomes disliked before resolveNextTrack runs -> invalidate and repick
  peekNextTrack(state, 'random', cache, () => 1) // 'c'
  assert.equal(cache.info?.itemId, 'c')
  const dislikedRes = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[0], dislikeIds: new Set(['c']) }),
    { mode: 'random', isAutoSkip: true, audioPrefetch: false, cache, randomInt: () => 0 }
  )
  assert.equal(dislikedRes.kind, 'play')
  assert.equal(dislikedRes.info.itemId, 'b')
  assert.equal(cache.info, null)

  // Cache item removed from playList -> invalidate and repick
  peekNextTrack(state, 'random', cache, () => 1) // 'c'
  const removedRes = resolveNextTrack(
    makeState({ playList: playList.filter((m) => m.itemId !== 'c'), playMusicInfo: playList[0] }),
    { mode: 'random', isAutoSkip: true, audioPrefetch: false, cache, randomInt: () => 1 }
  )
  assert.equal(removedRes.kind, 'play')
  assert.equal(removedRes.info.itemId, 'd')
  assert.equal(cache.info, null)

  // clearRandomNextCache resets all fields
  cache.info = playList[1]
  cache.historyListIndex = 2
  cache.isEnd = true
  clearRandomNextCache(cache)
  assert.deepEqual(cache, { info: null, historyListIndex: -1, isEnd: false })
})

test('random mode resets played when all regular tracks are played and honors history forward/backward', () => {
  const playList = ['a', 'b', 'c'].map((id) => makeTrack(id, { played: true }))
  const cache = createRandomNextCache()

  const peekEnd = peekNextTrack(makeState({ playList, playMusicInfo: playList[0] }), 'random', cache, () => 2)
  assert.equal(peekEnd?.itemId, 'c')
  assert.equal(cache.isEnd, true)

  const consumeEnd = resolveNextTrack(makeState({ playList, playMusicInfo: playList[0] }), {
    mode: 'random',
    isAutoSkip: true,
    audioPrefetch: false,
    cache,
  })
  assert.equal(consumeEnd.kind, 'play')
  assert.equal(consumeEnd.info.itemId, 'c')
  assert.equal(consumeEnd.resetPlayed, true)

  // Forward history hit resets stale isEnd from previous peek
  peekNextTrack(makeState({ playList, playMusicInfo: playList[0] }), 'random', cache, () => 0)
  assert.equal(cache.isEnd, true)
  const historyState = makeState({
    playList,
    playMusicInfo: playList[0],
    playHistoryList: [{ id: 'a', time: 1 }, { id: 'missing', time: 2 }, { id: 'b', time: 3 }],
    playInfo: { historyIndex: 0 },
  })
  const peekHist = peekNextTrack(historyState, 'random', cache)
  assert.equal(peekHist?.itemId, 'b')
  assert.equal(cache.historyListIndex, 2)
  assert.equal(cache.isEnd, false)

  const prevHist = resolvePrevTrack(
    makeState({
      playList,
      playMusicInfo: playList[2],
      playHistoryList: [{ id: 'a', time: 1 }, { id: 'gone', time: 2 }, { id: 'c', time: 3 }],
      playInfo: { historyIndex: 2 },
    }),
    { mode: 'random', isAutoSkip: false }
  )
  assert.equal(prevHist.kind, 'play')
  assert.equal(prevHist.info.itemId, 'a')
  assert.equal(prevHist.historyIndex, 0)

  const prevFromUnindexed = resolvePrevTrack(
    makeState({
      playList,
      playMusicInfo: playList[2],
      playHistoryList: [{ id: 'b', time: 1 }, { id: 'gone', time: 2 }],
      playInfo: { historyIndex: -1 },
    }),
    { mode: 'random', isAutoSkip: false }
  )
  assert.equal(prevFromUnindexed.kind, 'play')
  assert.equal(prevFromUnindexed.info.itemId, 'b')
  assert.equal(prevFromUnindexed.historyIndex, 0)
})

test('audioPrefetch in random mode delegates to consumePrefetchedRandom', () => {
  const playList = ['a', 'b'].map((id) => makeTrack(id))
  const state = makeState({ playList, playMusicInfo: playList[0] })
  const cache = createRandomNextCache()

  const hit = resolveNextTrack(state, {
    mode: 'random',
    isAutoSkip: true,
    audioPrefetch: true,
    cache,
    consumePrefetchedRandom: () => ({ info: playList[1], historyIndex: 4, resetPlayed: true }),
  })
  assert.deepEqual(hit, { kind: 'play', info: playList[1], historyIndex: 4, resetPlayed: true })

  const miss = resolveNextTrack(state, {
    mode: 'random',
    isAutoSkip: false,
    audioPrefetch: true,
    cache,
    consumePrefetchedRandom: () => null,
  })
  assert.deepEqual(miss, { kind: 'toggle_stop' })
})

test('list, listLoop, singleLoop, and none honor mode on auto skip and upgrade to listLoop on manual skip', () => {
  const playList = ['a', 'b', 'c'].map((id) => makeTrack(id))
  const cache = createRandomNextCache()

  // list at end
  const endIdle = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[2], playerPlaying: false }),
    { mode: 'list', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.deepEqual(endIdle, { kind: 'idle_end' })

  const endPlaying = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[2], playerPlaying: true }),
    { mode: 'list', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.deepEqual(endPlaying, { kind: 'noop' })

  const manualListWrap = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[2] }),
    { mode: 'list', isAutoSkip: false, audioPrefetch: false, cache }
  )
  assert.equal(manualListWrap.kind, 'play')
  assert.equal(manualListWrap.info.itemId, 'a')

  // singleLoop
  const autoSingle = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[1] }),
    { mode: 'singleLoop', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(autoSingle.kind, 'play')
  assert.equal(autoSingle.info.itemId, 'b')

  const manualSingleNext = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[1] }),
    { mode: 'singleLoop', isAutoSkip: false, audioPrefetch: false, cache }
  )
  assert.equal(manualSingleNext.kind, 'play')
  assert.equal(manualSingleNext.info.itemId, 'c')

  const manualSinglePrev = resolvePrevTrack(
    makeState({ playList, playMusicInfo: playList[0] }),
    { mode: 'singleLoop', isAutoSkip: false }
  )
  assert.equal(manualSinglePrev.kind, 'play')
  assert.equal(manualSinglePrev.info.itemId, 'c')

  // none
  const autoNone = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[1], playerPlaying: false }),
    { mode: 'none', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.deepEqual(autoNone, { kind: 'idle_end' })

  const manualNone = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[1] }),
    { mode: 'none', isAutoSkip: false, audioPrefetch: false, cache }
  )
  assert.equal(manualNone.kind, 'play')
  assert.equal(manualNone.info.itemId, 'c')

  // listLoop
  const loopNext = resolveNextTrack(
    makeState({ playList, playMusicInfo: playList[2] }),
    { mode: 'listLoop', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(loopNext.kind, 'play')
  assert.equal(loopNext.info.itemId, 'a')

  // filtered current track missing from regularList adjusts index cleanly
  const dislikeB = resolveNextTrack(
    makeState({
      playList,
      playMusicInfo: playList[1],
      playInfo: { lastTrackId: 'b' },
      dislikeIds: new Set(['a']),
    }),
    { mode: 'listLoop', isAutoSkip: true, audioPrefetch: false, cache }
  )
  assert.equal(dislikeB.kind, 'play')
  assert.equal(dislikeB.info.itemId, 'c')
})

test('single remaining disliked track triggers toggle_stop on peek, next, and prev', () => {
  const only = makeTrack('a')
  const state = makeState({ playList: [only], playMusicInfo: only, dislikeIds: new Set(['a']) })
  const cache = createRandomNextCache()

  assert.equal(peekNextTrack(state, 'listLoop', cache), null)
  assert.deepEqual(
    resolveNextTrack(state, { mode: 'listLoop', isAutoSkip: true, audioPrefetch: false, cache }),
    { kind: 'toggle_stop' }
  )
  assert.deepEqual(resolvePrevTrack(state, { mode: 'listLoop', isAutoSkip: false }), { kind: 'toggle_stop' })
})
