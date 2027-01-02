import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPlayerMusicInfo, createMetadataLoader } from './metadataLoaderCore.ts'

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const makePlayInfo = (id = 't1', overrides = {}) => ({
  itemId: `item-${id}`,
  listId: 'list-1',
  source: 'local',
  playLater: false,
  played: false,
  musicInfo: {
    id,
    name: `Song ${id}`,
    singer: `Artist ${id}`,
    interval: '03:00',
    meta: {
      musicId: id,
      albumName: 'Album X',
      picUrl: `https://example.com/${id}.jpg`,
      source: 'local',
      createTime: 0,
      updateTime: 0,
      posTime: 0,
      ...overrides.meta,
    },
    ...overrides.musicInfo,
  },
})

const createHarness = (overrides = {}) => {
  let currentTrackId = 't1'
  let currentPic = 'https://example.com/initial.jpg'
  const musicInfoUpdates = []
  const statusUpdates = []
  const picEvents = []
  const lyricEvents = []
  const picCalls = []

  const deps = {
    getCurrentTrackId: () => currentTrackId,
    getCurrentPic: () => currentPic,
    setMusicInfo: (info) => {
      musicInfoUpdates.push(info)
      if ('pic' in info) currentPic = info.pic
    },
    setStatusText: (text) => statusUpdates.push(text),
    onPicUpdated: (pic) => picEvents.push(pic),
    onLyricUpdated: (lyricInfo) => lyricEvents.push(lyricInfo),
    fetchMusicPic: async (params) => {
      picCalls.push(params)
      return { url: 'https://example.com/pic.jpg' }
    },
    checkPicUrl: async () => true,
    fetchMusicLyric: async () => ({ info: { lyric: '[00:00]hi', name: 'n', singer: 's', interval: '03:00' }, isFromCache: false }),
    checkCollect: async () => true,
    lyricLoadErrorText: () => 'lyric load error',
    ...overrides,
  }

  return {
    loader: createMetadataLoader(deps),
    setTrackId: (id) => {
      currentTrackId = id
    },
    setPic: (pic) => {
      currentPic = pic
    },
    musicInfoUpdates,
    statusUpdates,
    picEvents,
    lyricEvents,
    picCalls,
  }
}

test('buildPlayerMusicInfo resets collect and lyric fields, and null returns empty defaults', () => {
  const track = makePlayInfo('t1').musicInfo
  assert.deepEqual(buildPlayerMusicInfo(track), {
    id: 't1',
    pic: 'https://example.com/t1.jpg',
    name: 'Song t1',
    singer: 'Artist t1',
    album: 'Album X',
    lrc: null,
    tlrc: null,
    rlrc: null,
    awlrc: null,
    rawlrc: null,
    collect: false,
  })

  assert.deepEqual(buildPlayerMusicInfo(null), {
    id: null,
    pic: null,
    lrc: null,
    tlrc: null,
    rlrc: null,
    awlrc: null,
    rawlrc: null,
    name: '',
    singer: '',
    album: '',
    collect: false,
  })
})

test('stale generation responses are ignored even when musicInfo.id is unchanged after a second hydrate', async () => {
  const pic1 = deferred()
  const pic2 = deferred()
  const lrc1 = deferred()
  const lrc2 = deferred()
  const col1 = deferred()
  const col2 = deferred()

  let picIdx = 0
  let lrcIdx = 0
  let colIdx = 0
  const harness = createHarness({
    fetchMusicPic: () => [pic1.promise, pic2.promise][picIdx++],
    fetchMusicLyric: () => [lrc1.promise, lrc2.promise][lrcIdx++],
    checkCollect: () => [col1.promise, col2.promise][colIdx++],
  })

  const info = makePlayInfo('same-id')
  harness.setTrackId('same-id')

  const g1 = harness.loader.hydrate(info)
  const g2 = harness.loader.hydrate(info)
  assert.ok(g2 > g1)
  assert.equal(harness.loader.currentGeneration(), g2)

  // Resolve older generation first — everything must be dropped
  pic1.resolve({ url: 'https://example.com/stale.jpg' })
  lrc1.resolve({ info: { lyric: 'stale lyric', tlyric: 'stale t', name: 'n', singer: 's', interval: '01:00' }, isFromCache: false })
  col1.resolve(true)
  await Promise.resolve()
  await Promise.resolve()

  assert.deepEqual(harness.musicInfoUpdates, [])
  assert.deepEqual(harness.picEvents, [])
  assert.deepEqual(harness.lyricEvents, [])

  // Resolve current generation — all updates apply
  pic2.resolve({ url: 'https://example.com/fresh.jpg' })
  lrc2.resolve({
    info: {
      lyric: 'fresh lyric',
      tlyric: 'fresh t',
      awlyric: 'fresh aw',
      rlyric: 'fresh r',
      rawlrcInfo: { lyric: 'raw lyric' },
      name: 'n',
      singer: 's',
      interval: '01:00',
    },
    isFromCache: false,
  })
  col2.resolve(false)
  await Promise.resolve()
  await Promise.resolve()

  assert.deepEqual(harness.picEvents, ['https://example.com/fresh.jpg'])
  assert.equal(harness.lyricEvents.length, 1)
  assert.equal(harness.lyricEvents[0].lyric, 'fresh lyric')
  assert.ok(harness.musicInfoUpdates.some((u) => u.collect === false))
  assert.ok(
    harness.musicInfoUpdates.some(
      (u) =>
        u.lrc === 'fresh lyric' &&
        u.tlrc === 'fresh t' &&
        u.awlrc === 'fresh aw' &&
        u.rlrc === 'fresh r' &&
        u.rawlrc === 'raw lyric'
    )
  )
})

test('checkPicUrl failure triggers refresh=true retry capped strictly at 2 retries (3 fetchMusicPic calls max)', async () => {
  let callNum = 0
  const calls = []
  const harness = createHarness({
    fetchMusicPic: async (params) => {
      calls.push({ isRefresh: params.isRefresh })
      return { url: `https://example.com/pic-${++callNum}.jpg` }
    },
    checkPicUrl: async () => false,
  })

  const info = makePlayInfo('t1')
  const gen = harness.loader.nextGeneration()
  await harness.loader.loadImageUrl(info, undefined, 0, gen)
  // Allow chained async retries to settle
  for (let i = 0; i < 12; i++) await Promise.resolve()

  assert.deepEqual(calls, [{ isRefresh: undefined }, { isRefresh: true }, { isRefresh: true }])
})

test('checkPicUrl rejection also triggers refresh=true retry capped strictly at 2 retries', async () => {
  let callNum = 0
  const calls = []
  const harness = createHarness({
    fetchMusicPic: async (params) => {
      calls.push({ isRefresh: params.isRefresh })
      return { url: `https://example.com/rej-${++callNum}.jpg` }
    },
    checkPicUrl: async () => {
      throw new Error('img failed')
    },
  })

  const info = makePlayInfo('t1')
  const gen = harness.loader.nextGeneration()
  await harness.loader.loadImageUrl(info, undefined, 0, gen)
  for (let i = 0; i < 12; i++) await Promise.resolve()

  assert.deepEqual(calls, [{ isRefresh: undefined }, { isRefresh: true }, { isRefresh: true }])
})

test('fetchMusicPic rejection clears pic to null only when generation is still current', async () => {
  const stale = deferred()
  const harnessStale = createHarness({ fetchMusicPic: () => stale.promise })
  const info = makePlayInfo('t1')
  const g1 = harnessStale.loader.nextGeneration()
  const pStale = harnessStale.loader.loadImageUrl(info, false, 0, g1)
  harnessStale.loader.nextGeneration()
  stale.reject(new Error('network'))
  await pStale

  assert.deepEqual(harnessStale.musicInfoUpdates, [])
  assert.deepEqual(harnessStale.picEvents, [])

  const harnessCurrent = createHarness({
    fetchMusicPic: async () => {
      throw new Error('network')
    },
  })
  const gCur = harnessCurrent.loader.nextGeneration()
  await harnessCurrent.loader.loadImageUrl(info, false, 0, gCur)

  assert.deepEqual(harnessCurrent.musicInfoUpdates, [{ pic: null }])
  assert.deepEqual(harnessCurrent.picEvents, [null])
})

test('lyric fetch failure sets error status only when generation is still current', async () => {
  const stale = deferred()
  const harnessStale = createHarness({ fetchMusicLyric: () => stale.promise })
  const info = makePlayInfo('t1')
  const g1 = harnessStale.loader.nextGeneration()
  const pStale = harnessStale.loader.loadMusicLyric(info, g1)
  harnessStale.loader.nextGeneration()
  stale.reject(new Error('boom'))
  await pStale
  assert.deepEqual(harnessStale.statusUpdates, [])

  const harnessCurrent = createHarness({
    fetchMusicLyric: async () => {
      throw new Error('boom')
    },
  })
  const gCur = harnessCurrent.loader.nextGeneration()
  await harnessCurrent.loader.loadMusicLyric(info, gCur)
  assert.deepEqual(harnessCurrent.statusUpdates, ['lyric load error'])
})

test('dead pre-populated https meta.picUrl still runs checkPicUrl and recovers via isRefresh: true', async () => {
  const deadUrl = 'https://example.com/t1.jpg'
  const fallbackUrl = 'https://alt.example.com/working.jpg'
  const picCalls = []
  const checkedUrls = []

  const harness = createHarness({
    fetchMusicPic: async (params) => {
      picCalls.push({ isRefresh: params.isRefresh })
      return { url: params.isRefresh ? fallbackUrl : deadUrl }
    },
    checkPicUrl: async (url) => {
      checkedUrls.push(url)
      return url === fallbackUrl
    },
  })

  const info = makePlayInfo('t1', { meta: { picUrl: deadUrl } })
  // Simulate buildPlayerMusicInfo pre-populating playerState.musicInfo.pic with meta.picUrl
  harness.setPic(deadUrl)
  const gen = harness.loader.nextGeneration()
  await harness.loader.loadImageUrl(info, undefined, 0, gen)
  for (let i = 0; i < 12; i++) await Promise.resolve()

  assert.deepEqual(picCalls, [{ isRefresh: undefined }, { isRefresh: true }])
  assert.deepEqual(checkedUrls, [deadUrl, fallbackUrl])
  assert.deepEqual(harness.picEvents, [fallbackUrl])
})

test('concurrent explicit refresh requests for the same broken cover deduplicate into one fetch', async () => {
  const deadUrl = 'https://example.com/dead.jpg'
  const fallbackUrl = 'https://alt.example.com/recovered.jpg'
  const pending = deferred()
  let fetchCount = 0

  const harness = createHarness({
    fetchMusicPic: () => {
      fetchCount += 1
      return pending.promise
    },
    checkPicUrl: async () => true,
  })

  const info = makePlayInfo('t1', { meta: { picUrl: deadUrl } })
  harness.setPic(deadUrl)
  const gen = harness.loader.nextGeneration()

  const p1 = harness.loader.loadImageUrl(info, true, 0, gen)
  const p2 = harness.loader.loadImageUrl(info, true, 0, gen)
  pending.resolve({ url: fallbackUrl })
  await Promise.all([p1, p2])

  assert.equal(fetchCount, 1)
  assert.deepEqual(harness.picEvents, [fallbackUrl])
})
