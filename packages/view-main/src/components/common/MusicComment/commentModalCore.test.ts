import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createCommentModalController,
  createCommentState,
  type CommentCommonState,
  type CommentState,
} from './commentModalCore'

const makeTrack = (id: string, source: string): Koda.Music.MusicInfoOnline => ({
  id,
  name: `Song ${id}`,
  singer: 'Singer',
  interval: '04:00',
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

const makeSource = (id: string, extensionId = 'online-metadata'): Koda.IPCResource.SourceItem => ({
  extensionId,
  id,
  name: id.toUpperCase(),
  sId: `${extensionId}_${id}`,
})

const makeComment = (id: string): Koda.Resource.MusicCommentItem => ({
  id,
  userName: 'User',
  text: `Comment ${id}`,
  likedCount: 10,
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

test('P0: setInfo resets commonState.error on refresh and source switch after findMusic failure', async () => {
  const wyTrack = makeTrack('wy_1', 'wy')
  const txTrack = makeTrack('tx_1', 'tx')
  const wySource = makeSource('wy')
  const txSource = makeSource('tx')

  let hotState: CommentState = createCommentState()
  let newState: CommentState = createCommentState()
  let commonState: CommentCommonState = { loading: false, error: false }
  let available = false
  let shouldFailFind = true

  const controller = createCommentModalController({
    resolveSearchExtensionId: (s) => s.extensionId,
    findMusic: async () => {
      if (shouldFailFind) throw new Error('findMusic timeout')
      return txTrack
    },
    fetchComment: async ({ source, type, page }) => ({
      list: [makeComment(`${source}_${type}_p${page}`)],
      total: 40,
      limit: 20,
      page,
    }),
    onHotStateChange: (s) => {
      hotState = s
    },
    onNewStateChange: (s) => {
      newState = s
    },
    onCommonStateChange: (s) => {
      commonState = s
    },
    onCurrentMusicInfoChange: () => {},
    onAvailableChange: (v) => {
      available = v
    },
  })

  // Cross-platform findMusic fails -> commonState.error becomes true (no unhandled rejection)
  await controller.setInfo(wyTrack, txSource)
  assert.equal(commonState.error, true)
  assert.equal(commonState.loading, false)

  // Clicking Reload (refresh) clears commonState.error and loads tx comments
  shouldFailFind = false
  await controller.refresh()
  assert.equal(commonState.error, false)
  assert.equal(commonState.loading, false)
  assert.equal(available, true)
  await Promise.resolve()
  assert.equal(hotState.list[0]?.id, 'tx_hot_p1')
  assert.equal(newState.list[0]?.id, 'tx_new_p1')

  // Fail again on tx, then switch back to native wy -> error MUST clear immediately
  shouldFailFind = true
  await controller.setInfo(wyTrack, txSource)
  assert.equal(commonState.error, true)

  await controller.setInfo(wyTrack, wySource)
  assert.equal(commonState.error, false)
  await Promise.resolve()
  assert.equal(hotState.list[0]?.id, 'wy_hot_p1')
})

test('P1: setInfo ignores late findMusic resolution/rejection after switching sources', async () => {
  const wyTrack = makeTrack('wy_1', 'wy')
  const txTrack = makeTrack('tx_1', 'tx')
  const kgTrack = makeTrack('kg_1', 'kg')
  const wySource = makeSource('wy')
  const txSource = makeSource('tx')
  const kgSource = makeSource('kg')

  let hotState: CommentState = createCommentState()
  let commonState: CommentCommonState = { loading: false, error: false }
  let currentTrack: Koda.Music.MusicInfoOnline | null = null

  const txFind = createDeferred<Koda.Music.MusicInfoOnline | null>()
  const kgFind = createDeferred<Koda.Music.MusicInfoOnline | null>()

  const controller = createCommentModalController({
    resolveSearchExtensionId: (s) => s.extensionId,
    findMusic: async ({ source }) => {
      if (source === 'tx') return txFind.promise
      return kgFind.promise
    },
    fetchComment: async ({ source, type, page }) => ({
      list: [makeComment(`${source}_${type}_p${page}`)],
      total: 20,
      limit: 20,
      page,
    }),
    onHotStateChange: (s) => {
      hotState = s
    },
    onNewStateChange: () => {},
    onCommonStateChange: (s) => {
      commonState = s
    },
    onCurrentMusicInfoChange: (m) => {
      currentTrack = m
    },
    onAvailableChange: () => {},
  })

  // Start slow tx findMusic, then switch to kg (also async) -> tx resolving must NOT clear kg's loading flag
  const txPromise = controller.setInfo(wyTrack, txSource)
  assert.equal(commonState.loading, true)

  const kgPromise = controller.setInfo(wyTrack, kgSource)
  assert.equal(commonState.loading, true)

  txFind.resolve(txTrack)
  await txPromise
  assert.equal(commonState.loading, true)
  assert.equal(currentTrack, null)

  // Now switch back to native wy before kg finishes
  await controller.setInfo(wyTrack, wySource)
  await Promise.resolve()
  assert.equal(commonState.loading, false)
  assert.equal(currentTrack?.id, 'wy_1')
  assert.equal(hotState.list[0]?.id, 'wy_hot_p1')

  // Late kg rejection must NOT set commonState.error or overwrite wy
  kgFind.reject(new Error('late kg failure'))
  await kgPromise
  assert.equal(commonState.error, false)
  assert.equal(currentTrack?.id, 'wy_1')
  assert.equal(hotState.list[0]?.id, 'wy_hot_p1')
})

test('P1: loadCommentList ignores out-of-order concurrent page responses and clamps invalid pages/limits', async () => {
  const wyTrack = makeTrack('wy_1', 'wy')
  const wySource = makeSource('wy')

  let hotState: CommentState = createCommentState()
  const page2Deferred = createDeferred<Koda.IPCResource.MusicCommentResult>()
  const page3Deferred = createDeferred<Koda.IPCResource.MusicCommentResult>()

  const controller = createCommentModalController({
    resolveSearchExtensionId: (s) => s.extensionId,
    findMusic: async () => null,
    fetchComment: async ({ type, page }) => {
      if (type === 'hot' && page === 2) return page2Deferred.promise
      if (type === 'hot' && page === 3) return page3Deferred.promise
      return {
        list: [makeComment(`${type}_p${page}`)],
        total: 60,
        limit: page === 1 ? 20 : 0,
        page,
      }
    },
    onHotStateChange: (s) => {
      hotState = s
    },
    onNewStateChange: () => {},
    onCommonStateChange: () => {},
    onCurrentMusicInfoChange: () => {},
    onAvailableChange: () => {},
  })

  await controller.setInfo(wyTrack, wySource)
  await Promise.resolve()
  assert.equal(hotState.page, 1)
  assert.equal(hotState.maxPage, 3)

  // Fire Page 2 (slow) then Page 3 (fast)
  const p2 = controller.loadCommentList('hot', 2, 20)
  const p3 = controller.loadCommentList('hot', 3, 20)

  page3Deferred.resolve({ list: [makeComment('hot_p3')], total: 60, limit: 0, page: 3 })
  await p3
  assert.equal(hotState.page, 3)
  assert.equal(hotState.list[0]?.id, 'hot_p3')
  assert.equal(hotState.limit, 20)
  assert.equal(hotState.maxPage, 3)

  // Late Page 2 error must NOT overwrite Page 3
  page2Deferred.reject(new Error('late page 2 error'))
  await p2
  assert.equal(hotState.isLoadError, false)
  assert.equal(hotState.page, 3)
  assert.equal(hotState.list[0]?.id, 'hot_p3')
})
