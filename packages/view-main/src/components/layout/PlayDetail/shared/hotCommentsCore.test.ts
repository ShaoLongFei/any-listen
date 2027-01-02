import assert from 'node:assert/strict'
import test from 'node:test'

import { createClientResourceCache } from '../../../../shared/cache/clientResourceCache'
import { createHotCommentsController, type TrackHotCommentsState } from './hotCommentsCore'

const makeTrack = (id: string, source = 'wy'): Koda.Music.MusicInfoOnline => ({
  id,
  name: `Track ${id}`,
  singer: 'Artist',
  interval: '03:30',
  meta: {
    source,
    musicId: id,
    albumName: 'Album',
    qualitys: {},
    createTime: 0,
    updateTime: 0,
    posTime: 0,
  },
})

const makeComment = (id: string, text: string): Koda.Resource.MusicCommentItem => ({
  id,
  userName: 'Listener',
  text,
  likedCount: 100,
  time: 1700000000000,
})

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('hotComments cache hit bumps requestSeq so a stale in-flight fetch cannot overwrite cached track', async () => {
  const cache = createClientResourceCache<Koda.Resource.MusicCommentItem[]>(
    { name: 'test:hotComments:race', maxEntries: 10, ttlMs: 30 * 60_000 },
    { register: false }
  )
  const trackA = makeTrack('wy_A')
  const trackB = makeTrack('wy_B')
  let currentTrack: Koda.Music.MusicInfo | null = trackA
  let state: TrackHotCommentsState = { trackId: '', loading: false, comments: [], musicInfo: null }

  const deferredB = createDeferred<Koda.IPCResource.MusicCommentResult>()

  const controller = createHotCommentsController({
    cache,
    getCurrentTrack: () => currentTrack,
    fetchHotComments: async (musicInfo) => {
      if (musicInfo.id === 'wy_A') {
        return { list: [makeComment('a1', 'Track A comment')], total: 1, limit: 50, page: 1 }
      }
      return deferredB.promise
    },
    onStateChange: (next) => {
      state = next
    },
  })

  // 1. Load Track A -> populates cache
  await controller.loadForCurrentTrack()
  assert.equal(state.trackId, 'wy_A')
  assert.equal(state.comments[0].id, 'a1')

  // 2. Switch to uncached Track B -> fetch in flight
  currentTrack = trackB
  const loadB = controller.loadForCurrentTrack()
  assert.equal(state.trackId, 'wy_B')
  assert.equal(state.loading, true)

  // 3. Switch back to cached Track A before Track B finishes
  currentTrack = trackA
  await controller.loadForCurrentTrack()
  assert.equal(state.trackId, 'wy_A')
  assert.equal(state.loading, false)
  assert.equal(state.comments[0].id, 'a1')

  // 4. Stale Track B resolves late -> must NOT overwrite Track A
  deferredB.resolve({ list: [makeComment('b1', 'Track B comment')], total: 1, limit: 50, page: 1 })
  await loadB

  assert.equal(state.trackId, 'wy_A')
  assert.equal(state.musicInfo?.id, 'wy_A')
  assert.equal(state.comments[0].id, 'a1')
})

test('hotComments null track bumps requestSeq so a stale in-flight fetch cannot resurrect after playback clears', async () => {
  const cache = createClientResourceCache<Koda.Resource.MusicCommentItem[]>(
    { name: 'test:hotComments:null', maxEntries: 10, ttlMs: 30 * 60_000 },
    { register: false }
  )
  const trackB = makeTrack('wy_B')
  let currentTrack: Koda.Music.MusicInfo | null = trackB
  let state: TrackHotCommentsState = { trackId: '', loading: false, comments: [], musicInfo: null }
  const deferredB = createDeferred<Koda.IPCResource.MusicCommentResult>()

  const controller = createHotCommentsController({
    cache,
    getCurrentTrack: () => currentTrack,
    fetchHotComments: () => deferredB.promise,
    onStateChange: (next) => {
      state = next
    },
  })

  const loadB = controller.loadForCurrentTrack()
  currentTrack = null
  await controller.loadForCurrentTrack()
  assert.equal(state.trackId, '')
  assert.equal(state.musicInfo, null)

  deferredB.resolve({ list: [makeComment('b1', 'Late B')], total: 1, limit: 50, page: 1 })
  await loadB

  assert.equal(state.trackId, '')
  assert.equal(state.comments.length, 0)
  assert.equal(state.musicInfo, null)
})

test('hotComments does not poison cache with failures or empty lists and retries on next load', async () => {
  const cache = createClientResourceCache<Koda.Resource.MusicCommentItem[]>(
    { name: 'test:hotComments:empty', maxEntries: 10, ttlMs: 30 * 60_000 },
    { register: false }
  )
  const track = makeTrack('wy_C')
  let state: TrackHotCommentsState = { trackId: '', loading: false, comments: [], musicInfo: null }
  let attempt = 0

  const controller = createHotCommentsController({
    cache,
    getCurrentTrack: () => track,
    fetchHotComments: async () => {
      attempt += 1
      if (attempt === 1) throw new Error('offline')
      if (attempt === 2) return { list: [], total: 0, limit: 50, page: 1 }
      return { list: [makeComment('c1', 'Recovered hot comment')], total: 1, limit: 50, page: 1 }
    },
    onStateChange: (next) => {
      state = next
    },
  })

  // Attempt 1: throws -> not cached
  await controller.loadForCurrentTrack()
  assert.equal(state.comments.length, 0)
  assert.equal(cache.size, 0)

  // Attempt 2: returns [] -> must NOT poison cache for 30 minutes
  await controller.loadForCurrentTrack()
  assert.equal(state.comments.length, 0)
  assert.equal(cache.size, 0)

  // Attempt 3: succeeds with real comments -> cached and reused on Attempt 4
  await controller.loadForCurrentTrack()
  assert.equal(state.comments.length, 1)
  assert.equal(state.comments[0].id, 'c1')
  assert.equal(cache.size, 1)

  await controller.loadForCurrentTrack()
  assert.equal(attempt, 3)
  assert.equal(state.comments[0].id, 'c1')
})
