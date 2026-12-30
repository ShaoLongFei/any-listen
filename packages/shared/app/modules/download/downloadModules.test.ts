import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'

import { LIST_IDS } from '@any-listen/common/constants'

import { DownloadEnricher } from './downloadEnricher'
import {
  computeRetryDelayMs,
  dedupeTracks,
  DISK_LOW_ERROR_MESSAGE,
  GENERIC_ERROR_MESSAGE,
  isActiveTaskStatus,
  isForbiddenCollectionId,
  MAX_RETRY_DELAY_MS,
  parseMusicInfo,
  resolveTrackLyricKey,
  toFriendlyErrorMessage,
  UNAVAILABLE_ERROR_MESSAGE,
  workerKey,
  type ActiveWorker,
  type DownloadAssetMissingTracker,
} from './downloadHelpers'
import { DownloadReuse } from './downloadReuse'
import { DownloadScheduler } from './downloadScheduler'
import { DownloadWorker, writeTempFileFromStream } from './downloadWorker'
import { GlobalDownloadFilePool } from './filePool'
import { buildAudioFileKey, buildCoverFileKey, buildDownloadTrackKey } from './quality'
import type { DownloadDbAdapter, DownloadDependencies, FetchedCover, SharedCacheAudioMatch } from './types'

const makeTrack = (
  source: string,
  musicId: string,
  name = `Track ${musicId}`,
  picUrl?: string | null
): AnyListen.Music.MusicInfo =>
  ({
    id: `${source}_${musicId}`,
    name,
    singer: `Singer ${musicId}`,
    interval: '03:30',
    meta: {
      source,
      musicId,
      albumName: `Album ${musicId}`,
      picUrl: picUrl ?? null,
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  }) as AnyListen.Music.MusicInfo

const makeTempDir = async (t: TestContext): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-dl-modules-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

const createDeferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface ScopeState {
  tracks: Map<string, AnyListen.DownloadV2.DownloadedTrackRecord>
  collectionTracks: Map<string, Map<string, AnyListen.DownloadV2.DownloadCollectionTrackRecord>>
  tasks: Map<string, AnyListen.DownloadV2.DownloadTaskRecord>
  lyrics: Map<string, AnyListen.Music.LyricInfo>
}

const createMultiScopeFixture = () => {
  const scopes = new Map<string, ScopeState>()
  let activeScope = 'scope-a'
  const callCounts = {
    dlUpsertTrack: 0,
    saveDownloadedLyric: 0,
  }

  const getState = (scope = activeScope): ScopeState => {
    let s = scopes.get(scope)
    if (!s) {
      s = {
        tracks: new Map(),
        collectionTracks: new Map(),
        tasks: new Map(),
        lyrics: new Map(),
      }
      scopes.set(scope, s)
    }
    return s
  }

  const runInScope = async <T>(scope: string, fn: () => Promise<T> | T): Promise<T> => {
    const prev = activeScope
    activeScope = scope
    try {
      return await fn()
    } finally {
      activeScope = prev
    }
  }

  const lockChains = new Map<string, Promise<void>>()
  const withScopeMutationLock = <T>(scope: string, fn: () => Promise<T> | T): Promise<T> => {
    const prev = lockChains.get(scope) ?? Promise.resolve()
    const next = prev.then(() => runInScope(scope, fn))
    const tail = next.then(
      () => {},
      () => {}
    )
    lockChains.set(scope, tail)
    return next
  }

  const db = {
    dlGetTrack: (trackKey: string) => {
      const row = getState().tracks.get(trackKey)
      return row ? structuredClone(row) : null
    },
    dlUpsertTrack: (record: AnyListen.DownloadV2.DownloadedTrackRecord) => {
      callCounts.dlUpsertTrack++
      const s = getState()
      const existing = s.tracks.get(record.trackKey)
      s.tracks.set(record.trackKey, structuredClone(record))
      return {
        audioFileKey: existing && existing.audioFileKey !== record.audioFileKey ? existing.audioFileKey : null,
        coverFileKey:
          existing?.coverFileKey && existing.coverFileKey !== record.coverFileKey ? existing.coverFileKey : null,
      }
    },
    dlMarkSingle: (trackKey: string, now = Date.now()) => {
      const s = getState()
      const existing = s.tracks.get(trackKey)
      if (!existing) return null
      const updated = { ...existing, isSingle: true, singleAddedAt: now, updatedAt: now }
      s.tracks.set(trackKey, updated)
      return structuredClone(updated)
    },
    dlUpdateCollectionTrackStatus: (
      collectionId: string,
      trackKey: string,
      status: AnyListen.DownloadV2.DownloadCollectionTrackStatus
    ) => {
      const s = getState()
      let col = s.collectionTracks.get(collectionId)
      if (!col) {
        col = new Map()
        s.collectionTracks.set(collectionId, col)
      }
      const prev = col.get(trackKey)
      col.set(
        trackKey,
        prev
          ? { ...prev, status }
          : { collectionId, trackKey, position: col.size, trackJson: '{}', status, addedAt: Date.now() }
      )
    },
    dlListTasks: () => [...getState().tasks.values()].map((t) => structuredClone(t)),
    dlDeleteTask: (taskId: string) => {
      getState().tasks.delete(taskId)
    },
    saveDownloadedLyric: (id: string, lyricInfo: AnyListen.Music.LyricInfo) => {
      callCounts.saveDownloadedLyric++
      getState().lyrics.set(id, structuredClone(lyricInfo))
    },
  } as unknown as DownloadDbAdapter

  const clearedMissing: Array<{ scope: string; trackKey: string }> = []
  const missingSet = new Set<string>()
  const assetTracker: DownloadAssetMissingTracker = {
    isMissing: (scope, trackKey) => missingSet.has(`${scope}\0${trackKey}`),
    clearMissing: (scope, trackKey) => {
      missingSet.delete(`${scope}\0${trackKey}`)
      clearedMissing.push({ scope, trackKey })
    },
  }

  return {
    getState,
    runInScope,
    withScopeMutationLock,
    db,
    callCounts,
    assetTracker,
    clearedMissing,
    missingSet,
  }
}

const seedAudioInPool = async (
  tempDir: string,
  filePool: GlobalDownloadFilePool,
  scope: string,
  trackKey: string,
  quality: AnyListen.DownloadV2.DownloadQuality,
  ext: string,
  content: Buffer
): Promise<string> => {
  const partPath = path.join(tempDir, `seed-${Math.random().toString(36).slice(2)}.part`)
  await fs.writeFile(partPath, content)
  const fileKey = buildAudioFileKey(trackKey, quality, ext)
  const adopted = await filePool.adoptFromTemp('audio', partPath, fileKey, scope)
  return adopted.fileKey
}

const seedCoverInPool = async (
  tempDir: string,
  filePool: GlobalDownloadFilePool,
  scope: string,
  coverUrl: string,
  ext: string,
  content: Buffer
): Promise<string> => {
  const partPath = path.join(tempDir, `seed-cover-${Math.random().toString(36).slice(2)}.part`)
  await fs.writeFile(partPath, content)
  const fileKey = buildCoverFileKey(coverUrl, ext)
  const adopted = await filePool.adoptFromTemp('covers', partPath, fileKey, scope)
  return adopted.fileKey
}

const makeTrackRecord = (
  track: AnyListen.Music.MusicInfo,
  audioFileKey: string,
  actualQuality: AnyListen.DownloadV2.DownloadQuality,
  overrides: Partial<AnyListen.DownloadV2.DownloadedTrackRecord> = {}
): AnyListen.DownloadV2.DownloadedTrackRecord => {
  const trackKey = buildDownloadTrackKey(track)
  const now = Date.now()
  return {
    trackKey,
    musicId: track.id,
    source: track.meta.source,
    name: track.name,
    singer: track.singer,
    albumName: track.meta.albumName ?? null,
    interval: track.interval ?? null,
    trackJson: JSON.stringify(track),
    isSingle: false,
    requestedQuality: actualQuality,
    actualQuality,
    audioFileKey,
    audioExt: audioFileKey.split('.').pop() ?? 'mp3',
    audioSizeBytes: 128,
    coverFileKey: null,
    coverUrl: track.meta.picUrl ?? null,
    hasLyric: false,
    singleAddedAt: null,
    downloadedAt: now,
    updatedAt: now,
    ...overrides,
  }
}

const makeTaskRecord = (
  track: AnyListen.Music.MusicInfo,
  overrides: Partial<AnyListen.DownloadV2.DownloadTaskRecord> = {}
): AnyListen.DownloadV2.DownloadTaskRecord => {
  const trackKey = buildDownloadTrackKey(track)
  const now = Date.now()
  return {
    taskId: `task-${trackKey}`,
    trackKey,
    musicId: track.id,
    source: track.meta.source,
    name: track.name,
    singer: track.singer,
    trackJson: JSON.stringify(track),
    requestedQuality: '320k',
    targetSingle: true,
    targetCollections: [],
    status: 'queued',
    progressBytes: 0,
    totalBytes: 0,
    errorMessage: null,
    retryCount: 0,
    allowCellular: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

test('downloadHelpers: computeRetryDelayMs, toFriendlyErrorMessage, dedupeTracks, and small pure helpers', () => {
  assert.equal(computeRetryDelayMs(2000, 1), 2000)
  assert.equal(computeRetryDelayMs(2000, 2), 4000)
  assert.equal(computeRetryDelayMs(2000, 3), 8000)
  assert.equal(computeRetryDelayMs(2000, 10), MAX_RETRY_DELAY_MS)
  assert.equal(computeRetryDelayMs(0, 1), 0)
  assert.equal(computeRetryDelayMs(-100, 1), 0)
  assert.equal(computeRetryDelayMs(2000, 0), 0)
  assert.equal(computeRetryDelayMs(2000, -2), 0)

  assert.equal(toFriendlyErrorMessage(new Error('Rejected placeholder error audio')), '音源返回无效占位音频，请稍后重试或切换音质')
  assert.equal(toFriendlyErrorMessage(new Error('Downloaded asset file is empty')), '下载文件为空，请稍后重试')
  assert.equal(toFriendlyErrorMessage(new Error('Audio unavailable')), UNAVAILABLE_ERROR_MESSAGE)
  assert.equal(toFriendlyErrorMessage(new Error('暂无可用音源')), UNAVAILABLE_ERROR_MESSAGE)
  assert.equal(toFriendlyErrorMessage(new Error('custom message')), 'custom message')
  assert.equal(toFriendlyErrorMessage(new Error('')), GENERIC_ERROR_MESSAGE)
  assert.equal(toFriendlyErrorMessage('non-error'), GENERIC_ERROR_MESSAGE)

  const t1 = makeTrack('tx', '1', 'First')
  const t1Dup = makeTrack('tx', '1', 'Duplicate')
  const t2 = makeTrack('wy', '2', 'Second')
  const deduped = dedupeTracks([t1, t1Dup, t2])
  assert.equal(deduped.length, 2)
  assert.equal(deduped[0].trackKey, buildDownloadTrackKey(t1))
  assert.equal(deduped[0].track.name, 'First')
  assert.equal(deduped[1].trackKey, buildDownloadTrackKey(t2))

  assert.equal(workerKey('scope-a', 'task-1'), 'scope-a\0task-1')
  assert.equal(isForbiddenCollectionId(LIST_IDS.DEFAULT), true)
  assert.equal(isForbiddenCollectionId(LIST_IDS.LAST_PLAYED), true)
  assert.equal(isForbiddenCollectionId('custom-list'), false)
  assert.equal(isActiveTaskStatus('queued'), true)
  assert.equal(isActiveTaskStatus('resolving'), true)
  assert.equal(isActiveTaskStatus('downloading'), true)
  assert.equal(isActiveTaskStatus('paused'), false)
  assert.equal(isActiveTaskStatus('failed'), false)
  assert.equal(parseMusicInfo(JSON.stringify(t1))?.name, 'First')
  assert.equal(parseMusicInfo('{bad', makeTrackRecord(t2, 'a'.repeat(32) + '.mp3', '320k'))?.name, 'Second')
  assert.equal(parseMusicInfo('{bad', null), null)
  assert.equal(resolveTrackLyricKey(t1, 'tx:1'), 'tx_1')
  assert.equal(resolveTrackLyricKey(null, 'tx:1'), 'tx:1')
})

test('DownloadEnricher.fetchCoverAndLyric respects skipCoverIfExistingValid', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const coverUrl = 'https://example.com/cover.jpg'
  const existingCoverKey = await seedCoverInPool(tempDir, filePool, 'scope-a', coverUrl, 'jpg', Buffer.from('old-cover'))
  const track = makeTrack('tx', '10', 'Enrich Me', coverUrl)

  let fetchCoverCalls = 0
  let resolveCoverCalls = 0
  let fetchLyricCalls = 0
  const enricher = new DownloadEnricher({
    deps: {
      runInScope: fx.runInScope,
      db: fx.db,
      filePool,
      resolveCoverUrl: async () => {
        resolveCoverCalls++
        return coverUrl
      },
      fetchCover: async (): Promise<FetchedCover> => {
        fetchCoverCalls++
        return { bytes: Buffer.from('new-cover'), ext: 'jpg' }
      },
      fetchLyric: async () => {
        fetchLyricCalls++
        return { name: 'Track', singer: 'Singer', interval: null, lyric: '[00:01.00]hello' }
      },
    },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => false,
    getDisposeSignal: () => new AbortController().signal,
  })

  const skipped = await enricher.fetchCoverAndLyric('scope-a', track, {
    existingCoverUrl: coverUrl,
    existingCoverFileKey: existingCoverKey,
    existingHasLyric: false,
    skipCoverIfExistingValid: true,
    signal: new AbortController().signal,
  })
  assert.equal(skipped.adoptedCoverKey, null)
  assert.equal(fetchCoverCalls, 0)
  assert.equal(resolveCoverCalls, 0)
  assert.equal(fetchLyricCalls, 1)
  assert.equal(skipped.fetchedLyric?.lyric, '[00:01.00]hello')

  const refreshed = await enricher.fetchCoverAndLyric('scope-a', track, {
    existingCoverUrl: coverUrl,
    existingCoverFileKey: existingCoverKey,
    existingHasLyric: true,
    skipCoverIfExistingValid: false,
    signal: new AbortController().signal,
  })
  assert.equal(refreshed.adoptedCoverKey, existingCoverKey)
  assert.equal(fetchCoverCalls, 1)
  assert.equal(fetchLyricCalls, 1)
  assert.equal(refreshed.fetchedLyric, null)
  assert.deepEqual(
    await fs.readFile(filePool.resolvePath('covers', existingCoverKey)!),
    Buffer.from('new-cover')
  )
})

test('DownloadEnricher.backfillCoverAndLyric persists lyric under track.id and releases replaced cover key', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const oldCoverUrl = 'https://example.com/old.jpg'
  const newCoverUrl = 'https://example.com/new.jpg'
  const oldCoverKey = await seedCoverInPool(tempDir, filePool, 'scope-a', oldCoverUrl, 'jpg', Buffer.from('old'))
  const newCoverKey = buildCoverFileKey(newCoverUrl, 'jpg')

  const track = makeTrack('tx', '20', 'Backfill Track', newCoverUrl)
  const trackKey = buildDownloadTrackKey(track)
  const audioKey = await seedAudioInPool(tempDir, filePool, 'scope-a', trackKey, '320k', 'mp3', Buffer.from('audio-20'))

  await fx.runInScope('scope-a', () => {
    fx.getState('scope-a').tracks.set(
      trackKey,
      makeTrackRecord(track, audioKey, '320k', {
        coverFileKey: oldCoverKey,
        coverUrl: oldCoverUrl,
        hasLyric: false,
      })
    )
  })
  // Simulate old cover missing on disk so backfill replaces it with the new cover.
  await fs.unlink(filePool.resolvePath('covers', oldCoverKey)!)

  const enricher = new DownloadEnricher({
    deps: {
      runInScope: fx.runInScope,
      db: fx.db,
      filePool,
      fetchCover: async () => ({ bytes: Buffer.from('new-cover-bytes'), ext: 'jpg' }),
      fetchLyric: async () => ({ name: 'Backfill Track', singer: 'Singer', interval: null, lyric: '[00:00.00]lyric body' }),
    },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => false,
    getDisposeSignal: () => new AbortController().signal,
  })

  await enricher.backfillCoverAndLyric('scope-a', trackKey, track)

  const updated = fx.getState('scope-a').tracks.get(trackKey)!
  assert.equal(updated.coverFileKey, newCoverKey)
  assert.equal(updated.coverUrl, newCoverUrl)
  assert.equal(updated.hasLyric, true)
  assert.equal(fx.getState('scope-a').lyrics.get(track.id)?.lyric, '[00:00.00]lyric body')
  assert.equal(await filePool.hasFile('covers', newCoverKey), true)
  assert.equal(await filePool.hasFile('covers', oldCoverKey), false)
  const refIndex = JSON.parse(await fs.readFile(path.join(tempDir, 'global-ref-index.json'), 'utf8')) as {
    covers: Record<string, string[]>
  }
  assert.equal(refIndex.covers[oldCoverKey], undefined)
  assert.deepEqual(refIndex.covers[newCoverKey], ['scope-a'])
})

test('DownloadEnricher.backfillCoverAndLyric releases adopted cover and skips writes when disposeController aborts during lyric fetch', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const coverUrl = 'https://example.com/dispose-cover.jpg'
  const expectedCoverKey = buildCoverFileKey(coverUrl, 'jpg')
  const track = makeTrack('tx', '30', 'Dispose Track', coverUrl)
  const trackKey = buildDownloadTrackKey(track)
  const audioKey = await seedAudioInPool(tempDir, filePool, 'scope-a', trackKey, '320k', 'mp3', Buffer.from('audio-30'))

  await fx.runInScope('scope-a', () => {
    fx.getState('scope-a').tracks.set(trackKey, makeTrackRecord(track, audioKey, '320k'))
  })

  const disposeController = new AbortController()
  const lyricEntered = createDeferred()
  const releaseLyric = createDeferred()
  let disposed = false

  const enricher = new DownloadEnricher({
    deps: {
      runInScope: fx.runInScope,
      db: fx.db,
      filePool,
      fetchCover: async () => ({ bytes: Buffer.from('adopted-before-dispose'), ext: 'jpg' }),
      fetchLyric: async () => {
        lyricEntered.resolve()
        await releaseLyric.promise
        return { name: 'Dispose Track', singer: 'Singer', interval: null, lyric: '[00:00.00]too late' }
      },
    },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => disposed,
    getDisposeSignal: () => disposeController.signal,
  })

  const backfillPromise = enricher.backfillCoverAndLyric('scope-a', trackKey, track)
  await lyricEntered.promise

  // Cover has been adopted before abort fires.
  assert.equal(await filePool.hasFile('covers', expectedCoverKey), true)

  disposed = true
  disposeController.abort()
  releaseLyric.resolve()
  await backfillPromise

  assert.equal(await filePool.hasFile('covers', expectedCoverKey), false)
  assert.equal(fx.callCounts.dlUpsertTrack, 0)
  assert.equal(fx.callCounts.saveDownloadedLyric, 0)
  assert.equal(fx.getState('scope-a').tracks.get(trackKey)?.coverFileKey, null)
  assert.equal(fx.getState('scope-a').tracks.get(trackKey)?.hasLyric, false)
})

test('DownloadReuse.trySatisfyWithoutNetwork satisfies local track, preserves downloading task, and clears missing flag', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const enricher = new DownloadEnricher({
    deps: { runInScope: fx.runInScope, db: fx.db, filePool },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => false,
    getDisposeSignal: () => new AbortController().signal,
  })
  const reuse = new DownloadReuse({
    deps: { runInScope: fx.runInScope, db: fx.db, filePool },
    withScopeMutationLock: fx.withScopeMutationLock,
    enricher,
    assetTracker: fx.assetTracker,
  })

  const track1 = makeTrack('tx', '101', 'Local Queued')
  const track1Key = buildDownloadTrackKey(track1)
  const audio1 = await seedAudioInPool(tempDir, filePool, 'scope-a', track1Key, '320k', 'mp3', Buffer.from('local-1'))
  const s = fx.getState('scope-a')
  s.tracks.set(track1Key, makeTrackRecord(track1, audio1, '320k'))
  s.tasks.set('task-queued', makeTaskRecord(track1, { taskId: 'task-queued', status: 'queued', requestedQuality: '320k' }))
  fx.missingSet.add(`scope-a\0${track1Key}`)

  const reused1 = await reuse.trySatisfyWithoutNetwork('scope-a', track1Key, track1, '320k', {
    asSingle: true,
    collectionId: 'col-1',
  })
  assert.equal(reused1, true)
  assert.equal(s.tracks.get(track1Key)?.isSingle, true)
  assert.equal(s.collectionTracks.get('col-1')?.get(track1Key)?.status, 'completed')
  assert.equal(s.tasks.has('task-queued'), false)
  assert.deepEqual(fx.clearedMissing, [{ scope: 'scope-a', trackKey: track1Key }])

  const track2 = makeTrack('tx', '102', 'Local Downloading')
  const track2Key = buildDownloadTrackKey(track2)
  const audio2 = await seedAudioInPool(tempDir, filePool, 'scope-a', track2Key, 'flac', 'flac', Buffer.from('local-2'))
  s.tracks.set(track2Key, makeTrackRecord(track2, audio2, 'flac'))
  s.tasks.set(
    'task-downloading',
    makeTaskRecord(track2, { taskId: 'task-downloading', status: 'downloading', requestedQuality: '320k' })
  )

  const reused2 = await reuse.trySatisfyWithoutNetwork('scope-a', track2Key, track2, '320k', { asSingle: false })
  assert.equal(reused2, true)
  assert.equal(s.tasks.has('task-downloading'), true)
})

test('DownloadReuse.trySatisfyWithoutNetwork reuses cross-scope filePool audio and triggers backfillCoverAndLyric', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const coverUrl = 'https://example.com/cross-scope.jpg'
  const track = makeTrack('tx', '201', 'Cross Scope', coverUrl)
  const trackKey = buildDownloadTrackKey(track)
  const sharedAudioKey = await seedAudioInPool(
    tempDir,
    filePool,
    'scope-b',
    trackKey,
    'flac',
    'flac',
    Buffer.from('shared-flac-audio')
  )

  let backfillCalled = 0
  const enricher = new DownloadEnricher({
    deps: {
      runInScope: fx.runInScope,
      db: fx.db,
      filePool,
      fetchCover: async () => ({ bytes: Buffer.from('cross-cover'), ext: 'jpg' }),
      fetchLyric: async () => ({ name: 'Cross Scope', singer: 'Singer', interval: null, lyric: '[00:01.00]cross lyric' }),
    },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => false,
    getDisposeSignal: () => new AbortController().signal,
  })
  const origBackfill = enricher.backfillCoverAndLyric.bind(enricher)
  enricher.backfillCoverAndLyric = async (scope, key, tr) => {
    backfillCalled++
    return origBackfill(scope, key, tr)
  }

  const reuse = new DownloadReuse({
    deps: { runInScope: fx.runInScope, db: fx.db, filePool },
    withScopeMutationLock: fx.withScopeMutationLock,
    enricher,
    assetTracker: fx.assetTracker,
  })

  const reused = await reuse.trySatisfyWithoutNetwork('scope-a', trackKey, track, '320k', {
    asSingle: true,
    collectionId: 'col-x',
  })
  assert.equal(reused, true)
  assert.equal(backfillCalled, 1)

  const adopted = fx.getState('scope-a').tracks.get(trackKey)!
  assert.equal(adopted.audioFileKey, sharedAudioKey)
  assert.equal(adopted.actualQuality, 'flac')
  assert.equal(adopted.isSingle, true)
  assert.equal(adopted.hasLyric, true)
  assert.equal(adopted.coverFileKey, buildCoverFileKey(coverUrl, 'jpg'))
  assert.equal(fx.getState('scope-a').collectionTracks.get('col-x')?.get(trackKey)?.status, 'completed')

  // Releasing scope-b must keep the audio file alive because scope-a retained it.
  const unlinked = await filePool.release('audio', sharedAudioKey, 'scope-b')
  assert.equal(unlinked, false)
  assert.equal(await filePool.hasFile('audio', sharedAudioKey), true)
})

test('DownloadReuse.trySatisfyWithoutNetwork falls back cleanly when shared cache file is empty/corrupt', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const emptyCachePath = path.join(tempDir, 'empty-cache.mp3')
  await fs.writeFile(emptyCachePath, Buffer.alloc(0))

  const track = makeTrack('tx', '301', 'Corrupt Cache')
  const trackKey = buildDownloadTrackKey(track)

  const enricher = new DownloadEnricher({
    deps: { runInScope: fx.runInScope, db: fx.db, filePool },
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => false,
    getDisposeSignal: () => new AbortController().signal,
  })
  const reuse = new DownloadReuse({
    deps: {
      runInScope: fx.runInScope,
      db: fx.db,
      filePool,
      findSharedCacheAudio: async (): Promise<SharedCacheAudioMatch> => ({
        filePath: emptyCachePath,
        quality: '320k',
        ext: 'mp3',
      }),
    },
    withScopeMutationLock: fx.withScopeMutationLock,
    enricher,
    assetTracker: fx.assetTracker,
  })

  const reused = await reuse.trySatisfyWithoutNetwork('scope-a', trackKey, track, '320k', { asSingle: true })
  assert.equal(reused, false)
  assert.equal(fx.getState('scope-a').tracks.get(trackKey), undefined)
  assert.equal(await filePool.hasFile('audio', buildAudioFileKey(trackKey, '320k', 'mp3')), false)
})

const waitForCondition = async (
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
  label = 'condition'
): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

const createSchedulerFixture = async (
  t: TestContext,
  opts: {
    maxConcurrent?: number
    foregroundDeferMaxMs?: number
    minFreeDiskBytes?: number
    getFreeDiskBytes?: () => Promise<number>
    onDispatchWorker?: (
      worker: ActiveWorker,
      task: AnyListen.DownloadV2.DownloadTaskRecord,
      helpers: { scheduler: DownloadScheduler; getState: (scope?: string) => ScopeState }
    ) => Promise<void>
  } = {}
) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  const db = {
    ...fx.db,
    dlUpdateTaskStatus: (
      taskId: string,
      patch: {
        status: AnyListen.DownloadV2.DownloadTaskStatus
        errorMessage?: string | null
        retryCount?: number
        allowCellular?: boolean
        progressBytes?: number
        totalBytes?: number
      }
    ) => {
      const s = fx.getState()
      const task = s.tasks.get(taskId)
      if (!task) return
      s.tasks.set(taskId, {
        ...task,
        status: patch.status,
        errorMessage: patch.errorMessage !== undefined ? patch.errorMessage : task.errorMessage,
        retryCount: patch.retryCount !== undefined ? patch.retryCount : task.retryCount,
        allowCellular: patch.allowCellular !== undefined ? patch.allowCellular : task.allowCellular,
        progressBytes: patch.progressBytes !== undefined ? patch.progressBytes : task.progressBytes,
        totalBytes: patch.totalBytes !== undefined ? patch.totalBytes : task.totalBytes,
        updatedAt: Date.now(),
      })
    },
    dlGetOverview: () => {
      const s = fx.getState()
      return {
        singles: [...s.tracks.values()].filter((r) => r.isSingle).map((r) => structuredClone(r)),
        collections: [],
        tasks: [...s.tasks.values()].map((task) => structuredClone(task)),
        totalDownloadedBytes: 0,
      }
    },
  } as unknown as DownloadDbAdapter

  const deps: DownloadDependencies = {
    runInScope: fx.runInScope,
    db,
    filePool,
    resolveAudioStream: async () => null,
    getFreeDiskBytes: opts.getFreeDiskBytes ?? (async () => 10 * 1024 * 1024 * 1024),
    maxConcurrent: opts.maxConcurrent,
    foregroundDeferMaxMs: opts.foregroundDeferMaxMs,
    minFreeDiskBytes: opts.minFreeDiskBytes,
  }

  const scheduler = new DownloadScheduler({
    deps,
    getOverview: (scope) => fx.runInScope(scope, () => db.dlGetOverview()),
    onDispatchWorker: async (worker, task) => {
      if (opts.onDispatchWorker) {
        await opts.onDispatchWorker(worker, task, { scheduler, getState: fx.getState })
      }
    },
  })
  t.after(() => scheduler.dispose())

  return { tempDir, filePool, fx, db, scheduler }
}

test('DownloadScheduler.withScopeMutationLock serializes same-scope mutations and recovers after a thrown callback', async (t) => {
  const { scheduler } = await createSchedulerFixture(t)
  const events: string[] = []
  const firstEntered = createDeferred()
  const releaseFirst = createDeferred()

  const first = scheduler.withScopeMutationLock('scope-a', async () => {
    events.push('first:start')
    firstEntered.resolve()
    await releaseFirst.promise
    events.push('first:throw')
    throw new Error('boom')
  })

  await firstEntered.promise

  const second = scheduler.withScopeMutationLock('scope-a', async () => {
    events.push('second:start')
    await Promise.resolve()
    events.push('second:end')
    return 'ok-after-throw'
  })

  const third = scheduler.withScopeMutationLock('scope-a', async () => {
    events.push('third')
    return 42
  })

  // Confirm second has not started while first holds the lock.
  await new Promise((r) => setTimeout(r, 15))
  assert.deepEqual(events, ['first:start'])

  releaseFirst.resolve()
  await assert.rejects(first, /boom/)
  assert.equal(await second, 'ok-after-throw')
  assert.equal(await third, 42)
  assert.deepEqual(events, ['first:start', 'first:throw', 'second:start', 'second:end', 'third'])
})

test('DownloadScheduler.pump dispatches fairly across scopes via Round-Robin with maxConcurrent = 1', async (t) => {
  const dispatched: Array<{ scope: string; taskId: string }> = []
  const { filePool, fx, scheduler } = await createSchedulerFixture(t, {
    maxConcurrent: 1,
    onDispatchWorker: async (worker, task, helpers) => {
      dispatched.push({ scope: worker.scope, taskId: task.taskId })
      helpers.getState(worker.scope).tasks.delete(task.taskId)
      helpers.scheduler.releaseWorkerSlot(worker.key)
      void helpers.scheduler.pump()
    },
  })

  const a1 = makeTrack('tx', 'a1')
  const a2 = makeTrack('tx', 'a2')
  const b1 = makeTrack('tx', 'b1')
  const b2 = makeTrack('tx', 'b2')
  fx.getState('scopeA').tasks.set('a1', makeTaskRecord(a1, { taskId: 'a1' }))
  fx.getState('scopeA').tasks.set('a2', makeTaskRecord(a2, { taskId: 'a2' }))
  fx.getState('scopeB').tasks.set('b1', makeTaskRecord(b1, { taskId: 'b1' }))
  fx.getState('scopeB').tasks.set('b2', makeTaskRecord(b2, { taskId: 'b2' }))
  await filePool.setAccountHasPendingTasks('scopeA', true)
  await filePool.setAccountHasPendingTasks('scopeB', true)

  await scheduler.pump()
  await waitForCondition(() => dispatched.length === 4, 2000, 'all 4 round-robin dispatches')

  const scopesOrder = dispatched.map((d) => d.scope)
  assert.deepEqual(scopesOrder, ['scopeA', 'scopeB', 'scopeA', 'scopeB'])
})

test('DownloadScheduler yields during foreground playback and auto-dispatches after foregroundDeferMaxMs', async (t) => {
  const dispatched: string[] = []
  const { filePool, fx, scheduler } = await createSchedulerFixture(t, {
    maxConcurrent: 1,
    foregroundDeferMaxMs: 40,
    onDispatchWorker: async (worker, task, helpers) => {
      dispatched.push(task.taskId)
      helpers.getState(worker.scope).tasks.delete(task.taskId)
      helpers.scheduler.releaseWorkerSlot(worker.key)
    },
  })

  const track = makeTrack('tx', 'fg1')
  fx.getState('scopeA').tasks.set('fg-task', makeTaskRecord(track, { taskId: 'fg-task' }))
  await filePool.setAccountHasPendingTasks('scopeA', true)

  scheduler.notifyForegroundPlaybackActive(true)
  await scheduler.pump()
  assert.deepEqual(dispatched, [])

  // Never call notifyForegroundPlaybackActive(false): ceiling timer must dispatch automatically.
  await waitForCondition(() => dispatched.length === 1, 1000, 'foreground defer ceiling dispatch')
  assert.deepEqual(dispatched, ['fg-task'])
})

test('DownloadScheduler pauses queued and active tasks with DISK_LOW_ERROR_MESSAGE when free disk is below threshold', async (t) => {
  let freeDiskBytes = 10 * 1024 * 1024
  let activeWorkerRef: ActiveWorker | null = null
  const activeDispatched = createDeferred()

  const { filePool, fx, scheduler } = await createSchedulerFixture(t, {
    maxConcurrent: 2,
    minFreeDiskBytes: 1024 * 1024,
    getFreeDiskBytes: async () => freeDiskBytes,
    onDispatchWorker: async (worker) => {
      activeWorkerRef = worker
      activeDispatched.resolve()
    },
  })

  const t1 = makeTrack('tx', 'disk-1')
  const t2 = makeTrack('tx', 'disk-2')
  fx.getState('scopeA').tasks.set('t1', makeTaskRecord(t1, { taskId: 't1' }))
  await filePool.setAccountHasPendingTasks('scopeA', true)
  await scheduler.pump()
  await activeDispatched.promise

  fx.getState('scopeB').tasks.set('t2', makeTaskRecord(t2, { taskId: 't2' }))
  await filePool.setAccountHasPendingTasks('scopeB', true)

  freeDiskBytes = 512
  await scheduler.pump()

  assert.equal(activeWorkerRef!.controller.signal.aborted, true)
  assert.equal(activeWorkerRef!.abortReason, 'disk_low')

  const taskA = fx.getState('scopeA').tasks.get('t1')!
  const taskB = fx.getState('scopeB').tasks.get('t2')!
  assert.equal(taskA.status, 'paused')
  assert.equal(taskA.errorMessage, DISK_LOW_ERROR_MESSAGE)
  assert.equal(taskB.status, 'paused')
  assert.equal(taskB.errorMessage, DISK_LOW_ERROR_MESSAGE)
})

test('DownloadScheduler.dispose aborts getDisposeSignal and markInitialized resets it', async (t) => {
  const { scheduler } = await createSchedulerFixture(t)
  const initialSignal = scheduler.getDisposeSignal()
  assert.equal(initialSignal.aborted, false)
  assert.equal(scheduler.isDisposed(), false)

  scheduler.dispose()
  assert.equal(initialSignal.aborted, true)
  assert.equal(scheduler.isDisposed(), true)

  scheduler.markInitialized()
  const resetSignal = scheduler.getDisposeSignal()
  assert.equal(resetSignal.aborted, false)
  assert.equal(scheduler.isDisposed(), false)
})

test('writeTempFileFromStream writes chunks, reports byte progress, and aborts/destroys stream on AbortSignal', async (t) => {
  const tempDir = await makeTempDir(t)

  // Case 1: normal streaming writes all bytes and reports incremental progress
  const partOk = path.join(tempDir, 'ok.part')
  const progressEvents: number[] = []
  const chunks = [Buffer.from('hello '), Buffer.from('world!')]
  const readableOk = Readable.from(chunks)
  const written = await writeTempFileFromStream(readableOk, partOk, new AbortController().signal, (bytes) => {
    progressEvents.push(bytes)
  })
  assert.equal(written, 12)
  assert.deepEqual(progressEvents, [6, 12])
  assert.deepEqual(await fs.readFile(partOk), Buffer.from('hello world!'))

  // Case 2: abort mid-stream throws and destroys stream
  const partAbort = path.join(tempDir, 'abort.part')
  const ac = new AbortController()
  const abortStream = new Readable({
    read() {
      // Push first chunk once, then stay open until destroyed by abort
    },
  })
  abortStream.push(Buffer.from('partial'))

  const abortProgress: number[] = []
  const writePromise = writeTempFileFromStream(abortStream, partAbort, ac.signal, (bytes) => {
    abortProgress.push(bytes)
    ac.abort()
  })

  await assert.rejects(writePromise, /Aborted/)
  assert.deepEqual(abortProgress, [7])
  assert.equal(abortStream.destroyed, true)
})

test('DownloadWorker.runWorker guards finally dlGetTrack error during abort/teardown after adoptFromTemp and releases worker slot', async (t) => {
  const tempDir = await makeTempDir(t)
  const filePool = new GlobalDownloadFilePool(tempDir)
  await filePool.init()
  const fx = createMultiScopeFixture()

  let throwOnDlGetTrack = false
  let dlGetTrackCalls = 0
  let firstTaskId = ''
  const workerDispatched = createDeferred<Promise<void>>()
  const secondDispatched = createDeferred<string>()
  const releasedKeys: string[] = []

  const db = {
    ...fx.db,
    dlGetTrack: (trackKey: string) => {
      dlGetTrackCalls++
      if (throwOnDlGetTrack) {
        throw new Error('DB closed during teardown')
      }
      return fx.db.dlGetTrack(trackKey)
    },
    dlUpdateTaskStatus: (
      taskId: string,
      patch: {
        status: AnyListen.DownloadV2.DownloadTaskStatus
        errorMessage?: string | null
        retryCount?: number
        allowCellular?: boolean
        progressBytes?: number
        totalBytes?: number
      }
    ) => {
      const s = fx.getState()
      const task = s.tasks.get(taskId)
      if (!task) return
      s.tasks.set(taskId, {
        ...task,
        status: patch.status,
        errorMessage: patch.errorMessage !== undefined ? patch.errorMessage : task.errorMessage,
        retryCount: patch.retryCount !== undefined ? patch.retryCount : task.retryCount,
        allowCellular: patch.allowCellular !== undefined ? patch.allowCellular : task.allowCellular,
        progressBytes: patch.progressBytes !== undefined ? patch.progressBytes : task.progressBytes,
        totalBytes: patch.totalBytes !== undefined ? patch.totalBytes : task.totalBytes,
        updatedAt: Date.now(),
      })
    },
    dlUpdateTaskProgress: (taskId: string, progressBytes: number, totalBytes: number) => {
      const s = fx.getState()
      const task = s.tasks.get(taskId)
      if (!task) return
      s.tasks.set(taskId, { ...task, progressBytes, totalBytes, updatedAt: Date.now() })
    },
    dlGetOverview: () => {
      const s = fx.getState()
      return {
        singles: [],
        collections: [],
        tasks: [...s.tasks.values()].map((task) => structuredClone(task)),
        totalDownloadedBytes: 0,
      }
    },
  } as unknown as DownloadDbAdapter

  let scheduler!: DownloadScheduler
  let worker!: DownloadWorker

  const deps: DownloadDependencies = {
    runInScope: fx.runInScope,
    db,
    filePool,
    maxConcurrent: 1,
    getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
    resolveAudioStream: async () => ({
      stream: Readable.from([Buffer.from('adopted-audio-bytes')]),
      actualQuality: '320k',
      ext: 'mp3',
      totalBytes: 19,
    }),
    fetchCover: async () => {
      // Simulate abort + scoped DB teardown right after adoptFromTemp has succeeded.
      scheduler.abortWorker('scope-a', firstTaskId, 'dispose')
      throwOnDlGetTrack = true
      return null
    },
  }

  scheduler = new DownloadScheduler({
    deps,
    getOverview: (scope) => fx.runInScope(scope, () => db.dlGetOverview()),
    onDispatchWorker: async (activeWorker, task) => {
      if (task.taskId === firstTaskId) {
        const runPromise = worker.runWorker(activeWorker, task)
        workerDispatched.resolve(runPromise)
        await runPromise
        return
      }
      secondDispatched.resolve(task.taskId)
      scheduler.releaseWorkerSlot(activeWorker.key)
    },
  })
  t.after(() => scheduler.dispose())

  const origReleaseWorkerSlot = scheduler.releaseWorkerSlot.bind(scheduler)
  scheduler.releaseWorkerSlot = (key: string) => {
    releasedKeys.push(key)
    origReleaseWorkerSlot(key)
  }

  const enricher = new DownloadEnricher({
    deps,
    withScopeMutationLock: fx.withScopeMutationLock,
    isDisposed: () => scheduler.isDisposed(),
    getDisposeSignal: () => scheduler.getDisposeSignal(),
  })

  worker = new DownloadWorker({
    deps,
    scheduler,
    enricher,
    assetTracker: fx.assetTracker,
  })

  const t1 = makeTrack('tx', 'teardown-1', 'Teardown 1', 'https://example.com/teardown-1.jpg')
  const t2 = makeTrack('tx', 'teardown-2', 'Teardown 2')
  firstTaskId = `task-${buildDownloadTrackKey(t1)}`
  const secondTaskId = `task-${buildDownloadTrackKey(t2)}`
  fx.getState('scope-a').tasks.set(firstTaskId, makeTaskRecord(t1, { taskId: firstTaskId }))
  await filePool.setAccountHasPendingTasks('scope-a', true)

  await scheduler.pump()
  await assert.doesNotReject(workerDispatched.promise)

  assert.equal(dlGetTrackCalls, 2)
  assert.ok(releasedKeys.includes(workerKey('scope-a', firstTaskId)))

  // Confirm the slot is genuinely free and a subsequent queued task can be dispatched.
  throwOnDlGetTrack = false
  fx.getState('scope-a').tasks.set(secondTaskId, makeTaskRecord(t2, { taskId: secondTaskId }))
  await scheduler.pump()
  assert.equal(await secondDispatched.promise, secondTaskId)
})
