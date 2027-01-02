import assert from 'node:assert/strict'
import test from 'node:test'

import { createPlayMusicInfo, createPlayMusicInfoList } from '@koda/common/tools'

import { createPlaylistLoaderCore, type PlaylistLoaderCoreDeps } from './playlistLoaderCore.ts'

const makeTrack = (id: string): Koda.Music.MusicInfoOnline => ({
  id,
  name: `Track ${id}`,
  singer: `Artist ${id}`,
  interval: '03:00',
  meta: {
    source: 'wy',
    musicId: id,
    albumName: 'Album',
    picUrl: null,
    qualitys: {},
    createTime: 0,
    updateTime: 0,
    posTime: 0,
  },
})

const createHarness = (overrides: Partial<PlaylistLoaderCoreDeps> = {}) => {
  const state = {
    playInfo: {
      listId: '' as string | null,
      source: 'local' as Koda.Player.SourceType,
      isLinkedList: false,
    },
    playList: [] as Koda.Player.PlayMusicInfo[],
  }
  const setPlayMusicInfoCalls: Array<{ info: Koda.Player.PlayMusicInfo | null | undefined; index?: number | null }> = []
  const persistedSets: Koda.IPCPlayer.PlayerActionSet[] = []
  let playCount = 0

  const deps: PlaylistLoaderCoreDeps = {
    state,
    setPause: () => {},
    setPlayMusicInfo: (info, index) => {
      setPlayMusicInfoCalls.push({ info, index })
    },
    handlePlay: () => {
      playCount++
    },
    commitSetPlayListMusic: (list) => {
      state.playList = list
    },
    commitSetPlayListId: (listId, source) => {
      state.playInfo.listId = listId
      state.playInfo.source = source
    },
    commitSetIsLinkedList: (isLinkedList) => {
      state.playInfo.isLinkedList = isLinkedList
    },
    commitSetPlaying: () => {},
    setPlayListMusic: async (data) => {
      persistedSets.push(data)
      state.playList = data.list
      state.playInfo.listId = data.listId
      state.playInfo.source = data.source
    },
    setPlayListMusicUnplayedAll: async () => {},
    setPlayHistoryList: async () => {},
    isAutoCleanPlayedList: () => false,
    getSonglistDetailAll: async () => [],
    getTopSongsDetailAll: async () => [],
    ...overrides,
  }

  return {
    state,
    loader: createPlaylistLoaderCore(deps),
    setPlayMusicInfoCalls,
    persistedSets,
    getPlayCount: () => playCount,
  }
}

test('playing all or first 3 tracks of a chart replaces a stale 3-track subset queue with the full chart', async () => {
  const fullChart = Array.from({ length: 10 }, (_, i) => makeTrack(`s${i + 1}`))
  const preview3 = fullChart.slice(0, 3)

  for (const [label, index, isCleanHistory] of [
    ['play all (index 0)', 0, true],
    ['track 2 (index 1)', 1, false],
    ['track 3 (index 2)', 2, false],
  ] as const) {
    const harness = createHarness({
      getTopSongsDetailAll: async () => fullChart,
    })
    // Seed the queue with only the 3 preview tracks (e.g. previous background sync failed)
    harness.state.playList = createPlayMusicInfoList({
      musicInfos: preview3,
      listId: 'chart-1',
      source: 'topSongs',
      playLater: false,
    })
    harness.state.playInfo = {
      listId: 'chart-1',
      source: 'topSongs',
      isLinkedList: true,
    }

    await harness.loader.playOnlineList(
      'chart-1',
      fullChart,
      index,
      'topSongs',
      { extensionId: 'online-metadata', source: 'wy', date: '' },
      isCleanHistory
    )

    assert.equal(
      harness.state.playList.length,
      fullChart.length,
      `${label}: queue should expand from 3 tracks to all ${fullChart.length} chart tracks`
    )
    assert.deepEqual(
      harness.state.playList.map((m) => m.musicInfo.id),
      fullChart.map((m) => m.id),
      `${label}: queue track IDs should match full chart`
    )
    assert.equal(harness.setPlayMusicInfoCalls.at(-1)?.info?.musicInfo.id, fullChart[index].id)
    assert.ok(
      harness.setPlayMusicInfoCalls.every((c) => c.info != null),
      `${label}: setPlayMusicInfo must not be called with undefined/null`
    )
  }
})

test('fetchOnlineListDetailAll compares against current playList rather than targetList', async () => {
  const fullChart = Array.from({ length: 10 }, (_, i) => makeTrack(`s${i + 1}`))
  const preview3 = fullChart.slice(0, 3)

  const harness = createHarness({
    getTopSongsDetailAll: async () => fullChart,
  })
  harness.state.playList = createPlayMusicInfoList({
    musicInfos: preview3,
    listId: 'chart-1',
    source: 'topSongs',
    playLater: false,
  })
  harness.state.playInfo = {
    listId: 'chart-1',
    source: 'topSongs',
    isLinkedList: true,
  }

  // state.playList still has only 3 tracks while getTopSongsDetailAll returns the full 10-track chart
  await harness.loader.fetchOnlineListDetailAll('chart-1', 'topSongs', {
    extensionId: 'online-metadata',
    source: 'wy',
    date: '',
  })

  assert.equal(harness.state.playList.length, fullChart.length)
  assert.deepEqual(
    harness.state.playList.map((m) => m.musicInfo.id),
    fullChart.map((m) => m.id)
  )
})

test('clicking track 4 not in current queue does not emit a transient undefined setPlayMusicInfo call', async () => {
  const fullChart = Array.from({ length: 10 }, (_, i) => makeTrack(`s${i + 1}`))
  const preview3 = fullChart.slice(0, 3)

  const harness = createHarness({
    getTopSongsDetailAll: async () => fullChart,
  })
  harness.state.playList = createPlayMusicInfoList({
    musicInfos: preview3,
    listId: 'chart-1',
    source: 'topSongs',
    playLater: false,
  })
  harness.state.playInfo = {
    listId: 'chart-1',
    source: 'topSongs',
    isLinkedList: true,
  }

  await harness.loader.playOnlineList(
    'chart-1',
    fullChart,
    3,
    'topSongs',
    { extensionId: 'online-metadata', source: 'wy', date: '' },
    false
  )

  assert.equal(harness.state.playList.length, 10)
  assert.equal(harness.setPlayMusicInfoCalls.length, 1)
  assert.equal(harness.setPlayMusicInfoCalls[0].info?.musicInfo.id, 's4')
})

test('same listId under a different source replaces the queue instead of reusing', async () => {
  const songlistTracks = [makeTrack('shared-1'), makeTrack('sl-2')]
  const chartTracks = [makeTrack('shared-1'), makeTrack('ch-2'), makeTrack('ch-3')]

  const harness = createHarness({
    getTopSongsDetailAll: async () => chartTracks,
  })
  harness.state.playList = createPlayMusicInfoList({
    musicInfos: songlistTracks,
    listId: '100',
    source: 'songlist',
    playLater: false,
  })
  harness.state.playInfo = {
    listId: '100',
    source: 'songlist',
    isLinkedList: true,
  }

  await harness.loader.playOnlineList(
    '100',
    chartTracks,
    0,
    'topSongs',
    { extensionId: 'online-metadata', source: 'wy', date: '' },
    false
  )

  assert.equal(harness.state.playInfo.source, 'topSongs')
  assert.deepEqual(
    harness.state.playList.map((m) => m.musicInfo.id),
    chartTracks.map((m) => m.id)
  )
})

test('multi-page chart already loaded in queue is preserved when clicking a track from page 1', async () => {
  const fullChart500 = Array.from({ length: 20 }, (_, i) => makeTrack(`s${i + 1}`))
  const page1 = fullChart500.slice(0, 10)

  const harness = createHarness({
    getTopSongsDetailAll: async () => fullChart500,
  })
  harness.state.playList = createPlayMusicInfoList({
    musicInfos: fullChart500,
    listId: 'kg-8888',
    source: 'topSongs',
    playLater: false,
  })
  harness.state.playInfo = {
    listId: 'kg-8888',
    source: 'topSongs',
    isLinkedList: true,
  }

  await harness.loader.playOnlineList(
    'kg-8888',
    page1,
    4,
    'topSongs',
    { extensionId: 'online-metadata', source: 'kg', date: '' },
    false
  )

  assert.equal(harness.state.playList.length, 20)
  assert.equal(harness.persistedSets.length, 0)
  assert.equal(harness.setPlayMusicInfoCalls.at(-1)?.info?.musicInfo.id, 's5')
})

test('reusing queue with leading playLater tracks trims playLater only when isClianHistory is true and passes accurate index', async () => {
  const tracks = [makeTrack('a'), makeTrack('b'), makeTrack('c')]
  const playLaterTrack = createPlayMusicInfo({
    musicInfo: makeTrack('later'),
    listId: 'other',
    source: 'local',
    playLater: true,
  })

  // Case 1: isClianHistory = false -> keeps playLater at index 0, playing 'b' uses null index (resolved from playList)
  const hKeep = createHarness()
  hKeep.state.playList = [
    playLaterTrack,
    ...createPlayMusicInfoList({ musicInfos: tracks, listId: 'list-1', source: 'local', playLater: false }),
  ]
  hKeep.state.playInfo = { listId: 'list-1', source: 'local', isLinkedList: true }

  await hKeep.loader.playList('list-1', tracks, 1, false)
  assert.equal(hKeep.state.playList.length, 4)
  assert.equal(hKeep.setPlayMusicInfoCalls.at(-1)?.info?.musicInfo.id, 'b')
  assert.equal(hKeep.setPlayMusicInfoCalls.at(-1)?.index, null)

  // Case 2: isClianHistory = true -> trims leading playLater
  const hTrim = createHarness()
  hTrim.state.playList = [
    playLaterTrack,
    ...createPlayMusicInfoList({ musicInfos: tracks, listId: 'list-1', source: 'local', playLater: false }),
  ]
  hTrim.state.playInfo = { listId: 'list-1', source: 'local', isLinkedList: true }

  await hTrim.loader.playList('list-1', tracks, 1, true)
  assert.equal(hTrim.state.playList.length, 3)
  assert.equal(hTrim.setPlayMusicInfoCalls.at(-1)?.info?.musicInfo.id, 'b')
})

test('online songlist/chart reuses queue and preserves upNext even when isLinkedList=false and IDs use : vs _', async () => {
  const onlineTracks = ['101', '102', '103'].map((num) => ({
    ...makeTrack(`wy_${num}`),
    meta: { ...makeTrack(`wy_${num}`).meta, source: 'wy', musicId: num },
  }))
  const hydratedTracks = ['101', '102', '103'].map((num) => ({
    ...makeTrack(`wy:${num}`),
    meta: { ...makeTrack(`wy:${num}`).meta, source: 'wy', musicId: num },
  }))
  const upNextItem = createPlayMusicInfo({
    musicInfo: makeTrack('wy:999'),
    listId: 'other',
    source: 'local',
    playLater: true,
  })

  const state: {
    playInfo: { listId: string | null; source: Koda.Player.SourceType; isLinkedList: boolean }
    playList: Koda.Player.PlayMusicInfo[]
    queueOrigin: import('./queueOrigin').QueueOrigin | null
  } = {
    playInfo: { listId: 'pl-42', source: 'songlist', isLinkedList: false },
    playList: [
      upNextItem,
      ...createPlayMusicInfoList({
        musicInfos: hydratedTracks,
        listId: 'pl-42',
        source: 'songlist',
        playLater: false,
      }),
    ],
    // Simulate legacy SQLite hydration where platform was empty string
    queueOrigin: { kind: 'online_playlist', platform: '', listId: 'pl-42' },
  }

  const persistedSets: Koda.IPCPlayer.PlayerActionSet[] = []
  const setPlayMusicInfoCalls: Array<Koda.Player.PlayMusicInfo | null> = []
  let setPlayListIdCalls = 0
  let lastCommittedOrigin: import('./queueOrigin').QueueOrigin | null | undefined

  const loader = createPlaylistLoaderCore({
    state,
    setPause: () => {},
    setPlayMusicInfo: (info) => {
      setPlayMusicInfoCalls.push(info)
    },
    handlePlay: () => {},
    commitSetPlayListMusic: (list) => {
      state.playList = list
    },
    commitSetPlayListId: (listId, source, origin) => {
      setPlayListIdCalls += 1
      state.playInfo.listId = listId
      state.playInfo.source = source
      if (origin !== undefined) {
        state.queueOrigin = origin
        lastCommittedOrigin = origin
      }
      // Mirrors real commit.ts behavior: non-library origins always have isLinkedList = false
      if (state.queueOrigin?.kind !== 'library') {
        state.playInfo.isLinkedList = false
      }
    },
    commitSetIsLinkedList: (linked) => {
      state.playInfo.isLinkedList = state.queueOrigin?.kind === 'library' ? linked : false
    },
    commitSetPlaying: () => {},
    setPlayListMusic: async (data) => {
      persistedSets.push(data)
      state.playList = data.list
    },
    setPlayHistoryList: async () => {},
    isAutoCleanPlayedList: () => false,
    getSonglistDetailAll: async () => onlineTracks,
    getTopSongsDetailAll: async () => [],
  })

  // Click track 2 (wy_102) in the same online playlist: MUST reuse queue & preserve upNext
  await loader.playOnlineList(
    'pl-42',
    onlineTracks,
    1,
    'songlist',
    { extensionId: 'online-metadata', source: 'wy' },
    false
  )

  assert.equal(persistedSets.length, 0, 'queue must be reused without rewriting playList')
  assert.equal(state.playList.length, 4, 'upNext item must be preserved')
  assert.equal(state.playList[0].itemId, upNextItem.itemId)
  assert.equal(setPlayMusicInfoCalls.at(-1)?.musicInfo.id, 'wy:102')
  assert.equal(setPlayListIdCalls, 1, 'legacy empty platform origin should upgrade to wy')
  assert.deepEqual(lastCommittedOrigin, {
    kind: 'online_playlist',
    platform: 'wy',
    listId: 'pl-42',
    extensionId: 'online-metadata',
  })

  // Clicking a track in a DIFFERENT online playlist persists origin metadata in PlayerActionSet
  await loader.playOnlineList(
    'pl-99',
    onlineTracks,
    0,
    'songlist',
    { extensionId: 'online-metadata', source: 'wy' },
    false
  )
  assert.equal(persistedSets.length, 1)
  assert.deepEqual(persistedSets[0].origin, {
    kind: 'online_playlist',
    platform: 'wy',
    listId: 'pl-99',
    extensionId: 'online-metadata',
  })
  assert.equal(state.playInfo.isLinkedList, false)

  // Clicking track 3 on the newly loaded pl-99 (with isLinkedList=false) reuses queue cleanly
  await loader.playOnlineList(
    'pl-99',
    onlineTracks,
    2,
    'songlist',
    { extensionId: 'online-metadata', source: 'wy' },
    false
  )
  assert.equal(persistedSets.length, 1, 'subsequent track click on pl-99 must reuse queue')
  assert.equal(setPlayMusicInfoCalls.at(-1)?.musicInfo.id, 'wy_103')
})
