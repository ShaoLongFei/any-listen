import assert from 'node:assert/strict'
import test from 'node:test'

import { ListeningSessionTracker } from './listeningSessionTracker.ts'
import { CoverFetchScheduler } from './store/coverScheduler.ts'
import { computeHistoryIndexAfterRemoval } from './store/queueHistory.ts'
import { reorderQueueItems } from './store/queueReorder.ts'
import { LyricWindowSnapshotEmitter } from '../lyric/windowSnapshotCore.ts'
import {
  buildScrollRouteForOrigin,
  encodeSearchOriginListId,
  inferQueueOriginFromLegacy,
  isDownloadOrigin,
  isLibraryOrigin,
  isLinkedLibraryOrigin,
  isRoamOrigin,
  toLegacyListIdAndSource,
  type QueueOrigin,
} from './store/queueOrigin.ts'
import {
  buildNextShuffleCycle,
  buildShuffleOrder,
  getShuffleSuccessors,
  reconcileShuffleOrder,
} from './store/shuffleOrder.ts'
import { planSuccessors } from './store/successors.ts'
import { resolveNextTrack } from './store/queueNavigation.ts'
import { ClientResourceCache, cacheRegistry } from '../../shared/cache/clientResourceCache.ts'

const makeTrack = (id: string, overrides: Partial<Koda.Music.MusicInfoOnline> = {}): Koda.Music.MusicInfoOnline => ({
  id,
  name: overrides.name ?? `Track ${id}`,
  singer: overrides.singer ?? `Artist ${id}`,
  interval: overrides.interval !== undefined ? overrides.interval : '03:00',
  meta: {
    source: 'wy',
    musicId: id,
    albumName: 'Album',
    picUrl: null,
    createTime: 0,
    updateTime: 0,
    posTime: 0,
    ...overrides.meta,
  },
})

const makeQueueItem = (itemId: string, musicId = itemId, playLater = false): Koda.Player.PlayMusicInfo => ({
  itemId,
  musicInfo: makeTrack(musicId),
  listId: 'list-1',
  source: 'local',
  playLater,
  played: false,
})

test('batch queue reorder preserves exact relative order of moved items (fixes P0 reversal bug)', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((id) => makeQueueItem(id))
  const movedToEnd = reorderQueueItems(list, 5, ['b', 'd'])
  assert.deepEqual(movedToEnd.map((x) => x.itemId), ['a', 'c', 'e', 'b', 'd'])

  const movedToStart = reorderQueueItems(list, 0, ['c', 'd', 'e'])
  assert.deepEqual(movedToStart.map((x) => x.itemId), ['c', 'd', 'e', 'a', 'b'])

  const movedToMiddle = reorderQueueItems(list, 1, ['a', 'e'])
  assert.deepEqual(movedToMiddle.map((x) => x.itemId), ['b', 'a', 'e', 'c', 'd'])
})

test('LyricWindowSnapshotEmitter emits strictly monotonic rev snapshots with track/lyric/rate/offset state', () => {
  const emitted: Koda.DesktopLyric.LyricWindowSnapshot[] = []
  let nowMs = 10_000
  let currentTimeSec = 12.345
  const emitter = new LyricWindowSnapshotEmitter({
    getPlayerState: () => ({
      musicInfo: {
        id: 'wy:42',
        pic: 'https://img/42.jpg',
        lrc: '[00:00.00]Line 1',
        tlrc: null,
        rlrc: null,
        awlrc: null,
        rawlrc: null,
        name: 'Song 42',
        singer: 'Artist 42',
        album: 'Album 42',
        collect: false,
      },
      progress: { nowPlayTime: currentTimeSec, maxPlayTime: 180 },
      playbackRate: 1.25,
    }),
    getLyricOffsetMs: () => -150,
    getCurrentTimeSec: () => currentTimeSec,
    now: () => nowMs,
    dispatch: (snap) => emitted.push(snap),
  })

  emitter.setPlaybackStatus('playing')
  const s1 = emitter.emit()
  const s1SameMs = emitter.emit()
  nowMs += 500
  currentTimeSec = 30
  const s2 = emitter.emit(30)

  assert.equal(s1.rev, 10_000 * 1000)
  assert.equal(s1SameMs.rev, s1.rev + 1)
  assert.equal(s2.rev, 10_500 * 1000)
  assert.ok(s2.rev > s1SameMs.rev && s1SameMs.rev > s1.rev)
  assert.equal(s1.anchorTimeMs, 12345)
  assert.equal(s2.anchorTimeMs, 30000)
  assert.equal(s1.playbackRate, 1.25)
  assert.equal(s1.offsetMs, -150)
  assert.equal(s1.trackSummary?.durationMs, 180_000)
  assert.equal(emitted.length, 3)

  // Reload simulation: brand-new emitter created after 10ms without resetting consumer rev floor
  nowMs += 10
  const reloadedEmitter = new LyricWindowSnapshotEmitter({
    getPlayerState: () => ({
      musicInfo: {
        id: 'wy:42',
        pic: 'https://img/42.jpg',
        lrc: '[00:00.00]Line 1',
        tlrc: null,
        rlrc: null,
        awlrc: null,
        rawlrc: null,
        name: 'Song 42',
        singer: 'Artist 42',
        album: 'Album 42',
        collect: false,
      },
      progress: { nowPlayTime: 31, maxPlayTime: 180 },
      playbackRate: 1,
    }),
    getLyricOffsetMs: () => 0,
    getCurrentTimeSec: () => 31,
    now: () => nowMs,
    dispatch: (snap) => emitted.push(snap),
  })
  const afterReload = reloadedEmitter.emit()
  assert.ok(afterReload.rev > s2.rev, 'reloaded emitter rev must exceed previous session rev')
})

test('7-variant QueueOrigin isolates roam and download from library and routes search scrollListTo cleanly', () => {
  const roamLegacy = inferQueueOriginFromLegacy('roam:explore:sess-42', 'local', { isLinkedList: true })
  assert.equal(isRoamOrigin(roamLegacy), true)
  assert.equal(isLibraryOrigin(roamLegacy), false)
  assert.equal(isLinkedLibraryOrigin(roamLegacy), false)

  const downloadSingles = inferQueueOriginFromLegacy('download:singles', 'local', { isLinkedList: true })
  assert.equal(isDownloadOrigin(downloadSingles), true)
  assert.equal(isLibraryOrigin(downloadSingles), false)
  assert.equal(isLinkedLibraryOrigin(downloadSingles), false)

  const downloadCol = inferQueueOriginFromLegacy('download:col:col-99', 'local', { isLinkedList: true })
  assert.deepEqual(downloadCol, { kind: 'download', scope: 'collection', collectionId: 'col-99' })
  assert.equal(isLibraryOrigin(downloadCol), false)

  const linkedLib: QueueOrigin = { kind: 'library', playlistId: 'my-list', linked: true }
  const unlinkedLib: QueueOrigin = { kind: 'library', playlistId: 'my-list', linked: false }
  assert.equal(isLinkedLibraryOrigin(linkedLib), true)
  assert.equal(isLinkedLibraryOrigin(unlinkedLib), false)

  // Search round-trip & scroll route (fixes broken random generateId() search scrollListTo!)
  const searchOrigin: QueueOrigin = {
    kind: 'search',
    query: '稻香',
    platform: 'wy',
    extensionId: 'ext-online',
    page: 2,
  }
  const encoded = encodeSearchOriginListId({
    extId: 'ext-online',
    source: 'wy',
    text: '稻香',
    page: 2,
  })
  const decodedOrigin = inferQueueOriginFromLegacy(encoded, 'search')
  assert.deepEqual(decodedOrigin, searchOrigin)

  const route = buildScrollRouteForOrigin(searchOrigin, makeTrack('wy_100'), {
    buildQueryParams: (params) => new URLSearchParams(params).toString(),
    urlParamKeys: { type: 'type', source: 'source', queryType: 'queryType', query: 'query', page: 'page' },
    musicSearchType: 'music',
    formatSourceId: ({ extensionId, id }) => `${extensionId}__${id}`,
  })
  assert.ok(route)
  assert.equal(route.base, '/online')
  assert.equal(route.exactPathMatch, true)
  assert.ok(route.path.includes('type=search'))
  assert.ok(route.path.includes('source=ext-online__wy'))
  assert.ok(route.path.includes('page=2'))
  assert.ok(route.path.includes('mid=wy_100'))

  // All 7 variants round-trip via toLegacyListIdAndSource without crashing
  const variants: QueueOrigin[] = [
    linkedLib,
    { kind: 'online_playlist', platform: 'wy', listId: 'pl-1' },
    { kind: 'chart', platform: 'kg', boardId: 'top-1' },
    searchOrigin,
    { kind: 'roam', sessionId: 's1', mode: 'familiar' },
    { kind: 'download', scope: 'collection', collectionId: 'c1' },
    { kind: 'manual' },
  ]
  for (const variant of variants) {
    const legacy = toLegacyListIdAndSource(variant)
    assert.ok('source' in legacy)
  }
})

test('deterministic shuffleOrder matches planSuccessors (preparation / Up Next) and resolveNextTrack 100%', () => {
  const items = ['t1', 't2', 't3', 't4', 't5'].map((id) => makeQueueItem(id))
  const seededRng = (() => {
    let s = 42
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return s / 4294967296
    }
  })()

  const order = buildShuffleOrder(items, 't1', seededRng)
  assert.equal(order[0], 't1')
  assert.equal(order.length, 5)
  assert.deepEqual([...order].sort(), ['t1', 't2', 't3', 't4', 't5'])

  const state = {
    upNext: [],
    items,
    shuffleOrder: order,
    playMusicInfo: items[0],
    lastMainItemId: 't1',
    playInfo: { duration: 0, index: 0, listId: 'list-1', source: 'local' as const, historyIndex: -1, lastTrackId: 't1', isLinkedList: true },
    playHistoryList: [],
    dislikeIds: new Set<string>(),
    isPlayedStop: false,
    playerPlaying: true,
  }

  const planned = planSuccessors(state, 'random', 4)
  let cursorState = state
  for (const expected of planned) {
    const decision = resolveNextTrack(cursorState, { mode: 'random', isAutoSkip: true })
    assert.equal(decision.kind, 'play')
    assert.equal(decision.info.itemId, expected.info.itemId)
    cursorState = {
      ...cursorState,
      playMusicInfo: decision.info,
      lastMainItemId: decision.info.itemId,
    }
  }

  // Reconciling with an added track keeps prior order intact and inserts new item after current
  const withAdded = [...items, makeQueueItem('t6')]
  const reconciled = reconcileShuffleOrder(order, withAdded, 't1', () => 0.5)
  assert.equal(reconciled[0], 't1')
  assert.ok(reconciled.includes('t6'))
  assert.deepEqual(reconciled.filter((id) => id !== 't6'), order)

  // Cross-cycle wraparound: anchor wrapped track at index 0, never place just-finished track at index 1 (len > 2),
  // and traverse ALL tracks in the new cycle with zero skips or premature re-wrap!
  const cycle1 = ['t1', 't2', 't3', 't4', 't5']
  const endOfCycleState = {
    ...state,
    shuffleOrder: cycle1,
    playMusicInfo: items[4], // 't5' at end of cycle1
    lastMainItemId: 't5',
  }
  const wrapDecision = resolveNextTrack(endOfCycleState, { mode: 'random', isAutoSkip: true })
  assert.equal(wrapDecision.kind, 'play')
  assert.equal(wrapDecision.info.itemId, 't1')
  assert.equal(wrapDecision.wrappedCycle, true)

  // Test across multiple RNG seeds including edge values (0 and 0.999)
  for (const fixedRng of [() => 0, () => 0.25, () => 0.5, () => 0.999]) {
    const nextCycle = buildNextShuffleCycle(
      items,
      { anchorFirstItemId: wrapDecision.info.itemId, avoidSecondItemId: 't5' },
      fixedRng
    )
    assert.equal(nextCycle.length, 5)
    assert.equal(nextCycle[0], 't1', 'wrapped next track must be anchored at index 0')
    assert.notEqual(nextCycle[1], 't5', 'just-finished track must not land at index 1 when len > 2')
    assert.deepEqual([...nextCycle].sort(), ['t1', 't2', 't3', 't4', 't5'])

    // Walk the remaining 4 tracks of the new cycle: zero skipped tracks, zero premature wrappedCycle!
    let walkState = {
      ...endOfCycleState,
      shuffleOrder: nextCycle,
      playMusicInfo: items[0],
      lastMainItemId: 't1',
    }
    const visitedInNewCycle = ['t1']
    for (let step = 0; step < 4; step++) {
      const next = resolveNextTrack(walkState, { mode: 'random', isAutoSkip: true })
      assert.equal(next.kind, 'play')
      assert.equal(next.wrappedCycle, false, `step ${step} must not wrap early`)
      visitedInNewCycle.push(next.info.itemId)
      walkState = {
        ...walkState,
        playMusicInfo: next.info,
        lastMainItemId: next.info.itemId,
      }
    }
    assert.deepEqual([...visitedInNewCycle].sort(), ['t1', 't2', 't3', 't4', 't5'])
    // Only the 5th skip (after all 5 tracks played) wraps to the following cycle
    const nextWrap = resolveNextTrack(walkState, { mode: 'random', isAutoSkip: true })
    assert.equal(nextWrap.kind, 'play')
    assert.equal(nextWrap.wrappedCycle, true)
  }

  const byId = new Map(items.map((item) => [item.itemId, item]))
  const successors = getShuffleSuccessors(order, byId, 't1', new Set([order[1]]), 2)
  assert.deepEqual(successors.map((s) => s.info.itemId), [order[2], order[3]])
})

test('computeHistoryIndexAfterRemoval handles current item deletion and arbitrary index ordering', () => {
  // Deleting the exact active history entry MUST reset cursor to -1 (not decrement!)
  assert.equal(computeHistoryIndexAfterRemoval(2, [2]), -1)
  assert.equal(computeHistoryIndexAfterRemoval(2, [0, 2, 4]), -1)
  assert.equal(computeHistoryIndexAfterRemoval(2, [4, 2, 0]), -1)

  // Deleting items before current shifts cursor accurately regardless of input ordering or duplicates
  assert.equal(computeHistoryIndexAfterRemoval(4, [0, 1]), 2)
  assert.equal(computeHistoryIndexAfterRemoval(4, [5, 1, 3, 1]), 2)
  assert.equal(computeHistoryIndexAfterRemoval(1, [2, 3, 4]), 1)
  assert.equal(computeHistoryIndexAfterRemoval(-1, [0, 1]), -1)
})

test('ListeningSessionTracker unifies monthly play stats and Roam feedback without double reporting', () => {
  const stats: Array<{ id: string; seconds: number }> = []
  const feedbacks: Array<{ id: string; event: string; isRoam: boolean; sessionId?: string }> = []

  const tracker = new ListeningSessionTracker({
    onRecordStat: (e) => stats.push({ id: e.musicInfo.id, seconds: e.seconds }),
    onRoamFeedback: (e) =>
      feedbacks.push({ id: e.musicInfo.id, event: e.event, isRoam: e.isRoam, sessionId: e.roamSessionId }),
  })

  const roamOrigin: QueueOrigin = { kind: 'roam', sessionId: 'roam-1', mode: 'explore' }
  const t1 = makeTrack('t1')
  const t2 = makeTrack('t2')

  // Track 1: early skip in roam after 5 seconds (ignores seek jump of +50s)
  tracker.onTrackChanged(t1, roamOrigin, 0, 180)
  for (let sec = 1; sec <= 5; sec++) {
    tracker.onTimeUpdate({ trackId: 't1', musicInfo: t1, origin: roamOrigin, playing: true, currentTimeSec: sec, durationSec: 180 })
  }
  // Seek jump (+50s) must be ignored
  tracker.onTimeUpdate({ trackId: 't1', musicInfo: t1, origin: roamOrigin, playing: true, currentTimeSec: 55, durationSec: 180 })
  // Switch to Track 2 -> flushes skip_early for t1, NO monthly stat (< 10s)
  tracker.onTrackChanged(t2, roamOrigin, 0, 100)

  assert.equal(stats.length, 0)
  assert.deepEqual(feedbacks, [{ id: 't1', event: 'skip_early', isRoam: true, sessionId: 'roam-1' }])

  // Track 2: listen for 26 contiguous seconds -> triggers live monthly stat at 25s, then ended -> complete feedback
  for (let sec = 1; sec <= 26; sec++) {
    tracker.onTimeUpdate({ trackId: 't2', musicInfo: t2, origin: roamOrigin, playing: true, currentTimeSec: sec, durationSec: 100 })
  }
  assert.equal(stats.length, 1)
  assert.equal(stats[0].id, 't2')
  assert.equal(stats[0].seconds, 25)

  tracker.onTrackEnded()
  // Stat not double-reported; complete feedback emitted once
  assert.equal(stats.length, 1)
  assert.equal(feedbacks.length, 2)
  assert.equal(feedbacks[1].event, 'complete')

  // Duplicate onTrackEnded does not double-fire
  tracker.onTrackEnded()
  assert.equal(feedbacks.length, 2)
})

test('CoverFetchScheduler coalesces duplicate visible rows into one fetch, skips cancelled rows, and retries failed', async () => {
  let fetchCalls = 0
  let shouldFail = false
  const deliveredA: string[] = []
  const deliveredB: string[] = []
  const deliveredCancelled: string[] = []

  const scheduler = new CoverFetchScheduler({
    delayMs: 50,
    maxConcurrency: 2,
    getCachedUrl: () => null,
    fetchCover: async (req) => {
      fetchCalls += 1
      if (shouldFail) throw new Error('no provider')
      return { url: `https://cdn.example/${req.musicInfo.id}.jpg`, isFromCache: false }
    },
  })

  const t1 = makeTrack('100')
  const t2 = makeTrack('200')

  // Two rows requesting the exact same canonical track coalesce into ONE IPC fetch
  const cancelA = scheduler.request({ musicInfo: t1 }, (url) => deliveredA.push(url))
  const cancelB = scheduler.request({ musicInfo: t1 }, (url) => deliveredB.push(url))
  // Third row cancelled before flush never hits IPC
  const cancelC = scheduler.request({ musicInfo: t2 }, (url) => deliveredCancelled.push(url))
  cancelC()

  scheduler.flushNow()
  await new Promise((r) => setTimeout(r, 10))

  assert.equal(fetchCalls, 1)
  assert.deepEqual(deliveredA, ['https://cdn.example/100.jpg'])
  assert.deepEqual(deliveredB, ['https://cdn.example/100.jpg'])
  assert.deepEqual(deliveredCancelled, [])
  // Subscribers auto-unsubscribe once delivered so list rows never leak closures even if cancel is dropped
  assert.equal(scheduler.activeSubscriptionCount, 0)
  assert.equal(scheduler.pendingCount, 0)
  // Subsequent entity updates must not invoke already-delivered/unmounted row callbacks
  scheduler.notifyTrackUpdated('wy:100', makeTrack('100', { meta: { picUrl: 'https://cdn.example/updated.jpg' } }))
  assert.deepEqual(deliveredA, ['https://cdn.example/100.jpg'])
  assert.deepEqual(deliveredB, ['https://cdn.example/100.jpg'])
  cancelA()
  cancelB()

  // Retry failed once provider registers
  shouldFail = true
  const t3 = makeTrack('300')
  const delivered3: string[] = []
  const cancel3 = scheduler.request({ musicInfo: t3 }, (url) => delivered3.push(url))
  scheduler.flushNow()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(delivered3.length, 0)
  assert.equal(scheduler.activeSubscriptionCount, 1)

  shouldFail = false
  scheduler.retryFailed()
  scheduler.flushNow()
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(delivered3, ['https://cdn.example/300.jpg'])
  assert.equal(scheduler.activeSubscriptionCount, 0)
  cancel3()
  scheduler.clear()
})

test('ClientResourceCache policy for picCache integrates with cacheRegistry release/ext lifecycle', () => {
  const testPicCache = new ClientResourceCache<Koda.IPCMusic.MusicPicInfo>({
    name: 'test:player:pic',
    maxEntries: 10,
    ttlMs: 60_000,
    clearOnRelease: true,
    clearOnExtChange: true,
  })
  testPicCache.set('wy:1', { url: 'https://img/1.jpg', isFromCache: true })
  assert.equal(testPicCache.size, 1)

  cacheRegistry.clearOnRelease()
  assert.equal(testPicCache.size, 0)

  testPicCache.set('wy:2', { url: 'https://img/2.jpg', isFromCache: true })
  cacheRegistry.clearOnExtChange()
  assert.equal(testPicCache.size, 0)
  testPicCache.dispose()
})
