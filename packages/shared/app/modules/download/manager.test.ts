import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'

import { LIST_IDS } from '@koda/common/constants'

import { KNOWN_ERROR_AUDIO_HASHES } from '../proxyServer/cache'
import { GlobalDownloadFilePool } from './filePool'
import { computeRetryDelayMs, DEFAULT_MAX_CONCURRENT, DEFAULT_RETRY_DELAY_MS, DownloadManager, MAX_AUTO_RETRIES } from './manager'
import { buildAudioFileKey, buildDownloadTrackKey, maxQuality, qualityRank } from './quality'
import type { DownloadDbAdapter, DownloadDependencies, ResolvedAudioStream } from './types'

const makeTrack = (source: string, musicId: string, name = `Track ${musicId}`, picUrl?: string): Koda.Music.MusicInfo =>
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
  }) as Koda.Music.MusicInfo

const bufferStream = (buf: Buffer): Readable => Readable.from([buf])

const createDeferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const waitFor = async (predicate: () => boolean | Promise<boolean>, timeoutMs = 4000, label = 'condition') => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`)
}

interface ScopeState {
  tracks: Map<string, Koda.DownloadV2.DownloadedTrackRecord>
  collections: Map<string, Koda.DownloadV2.DownloadCollectionRecord>
  collectionTracks: Map<string, Map<string, Koda.DownloadV2.DownloadCollectionTrackRecord>>
  tasks: Map<string, Koda.DownloadV2.DownloadTaskRecord>
  lyrics: Map<string, Koda.Music.LyricInfo>
}

const makeScopeState = (): ScopeState => ({
  tracks: new Map(),
  collections: new Map(),
  collectionTracks: new Map(),
  tasks: new Map(),
  lyrics: new Map(),
})

const clone = <T>(v: T): T => structuredClone(v)

const createInMemoryMultiScopeDb = () => {
  const scopes = new Map<string, ScopeState>()
  let activeScope = 'default'

  const getState = (scope = activeScope): ScopeState => {
    let s = scopes.get(scope)
    if (!s) {
      s = makeScopeState()
      scopes.set(scope, s)
    }
    return s
  }

  const isAudioReferenced = (s: ScopeState, key: string) => {
    for (const t of s.tracks.values()) if (t.audioFileKey === key) return true
    return false
  }

  const isCoverReferenced = (s: ScopeState, key: string) => {
    for (const t of s.tracks.values()) if (t.coverFileKey === key) return true
    for (const c of s.collections.values()) if (c.coverFileKey === key) return true
    return false
  }

  const collectOrphans = (s: ScopeState, trackKeys: string[]): Koda.DownloadV2.DownloadOrphanAsset[] => {
    const orphans: Koda.DownloadV2.DownloadOrphanAsset[] = []
    for (const trackKey of new Set(trackKeys)) {
      const row = s.tracks.get(trackKey)
      if (!row || row.isSingle) continue
      let inCollection = false
      for (const map of s.collectionTracks.values()) {
        if (map.has(trackKey)) {
          inCollection = true
          break
        }
      }
      if (inCollection) continue
      s.tracks.delete(trackKey)
      let lyricKey = row.musicId || row.trackKey
      if (row.track && typeof row.track.id === 'string' && row.track.id.trim()) {
        lyricKey = row.track.id.trim()
      }
      s.lyrics.delete(lyricKey)
      orphans.push({
        trackKey: row.trackKey,
        musicId: row.musicId,
        audioFileKey: isAudioReferenced(s, row.audioFileKey) ? null : row.audioFileKey,
        coverFileKey: row.coverFileKey && !isCoverReferenced(s, row.coverFileKey) ? row.coverFileKey : null,
      })
    }
    return orphans
  }

  const detachCollectionFromTask = (s: ScopeState, collectionId: string, now: number) => {
    for (const task of [...s.tasks.values()]) {
      if (!task.targetCollections.includes(collectionId)) continue
      const next = task.targetCollections.filter((id) => id !== collectionId)
      if (!task.targetSingle && next.length === 0) {
        s.tasks.delete(task.taskId)
      } else {
        s.tasks.set(task.taskId, { ...task, targetCollections: next, updatedAt: now })
      }
    }
  }

  const computeCollectionSummary = (
    s: ScopeState,
    col: Koda.DownloadV2.DownloadCollectionRecord
  ): Koda.DownloadV2.DownloadCollectionRecord => {
    const map = s.collectionTracks.get(col.collectionId)
    let completedCount = 0
    let failedCount = 0
    let totalBytes = 0
    if (map) {
      for (const ct of map.values()) {
        if (ct.status === 'completed') completedCount++
        if (ct.status === 'failed') failedCount++
        const track = s.tracks.get(ct.trackKey)
        if (track) totalBytes += track.audioSizeBytes
      }
    }
    return { ...clone(col), completedCount, failedCount, totalBytes }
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

  const db = {
    dlGetOverview: () => {
      const s = getState()
      const singles = [...s.tracks.values()]
        .filter((t) => t.isSingle)
        .sort((a, b) => (b.singleAddedAt ?? 0) - (a.singleAddedAt ?? 0))
        .map(clone)
      const collections = [...s.collections.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((c) => computeCollectionSummary(s, c))
      const tasks = [...s.tasks.values()].sort((a, b) => a.createdAt - b.createdAt).map(clone)
      let totalBytes = 0
      for (const t of s.tracks.values()) totalBytes += t.audioSizeBytes
      return { singles, collections, tasks, totalBytes }
    },
    dlTotalTrackCount: () => getState().tracks.size,
    dlGetTrack: (trackKey) => {
      const row = getState().tracks.get(trackKey)
      return row ? clone(row) : null
    },
    dlUpsertTrack: (record) => {
      const s = getState()
      const existing = s.tracks.get(record.trackKey)
      const merged: Koda.DownloadV2.DownloadedTrackRecord = {
        ...clone(record),
        albumName: record.albumName ?? existing?.albumName ?? null,
        interval: record.interval ?? existing?.interval ?? null,
        isSingle: Boolean(existing?.isSingle) || record.isSingle,
        hasLyric: Boolean(existing?.hasLyric) || record.hasLyric,
        coverFileKey: record.coverFileKey ?? existing?.coverFileKey ?? null,
        coverUrl: record.coverUrl ?? existing?.coverUrl ?? null,
        singleAddedAt: record.isSingle ? record.singleAddedAt ?? existing?.singleAddedAt ?? record.updatedAt : existing?.singleAddedAt ?? null,
      }
      s.tracks.set(merged.trackKey, merged)
      return {
        audioFileKey:
          existing && existing.audioFileKey !== merged.audioFileKey && !isAudioReferenced(s, existing.audioFileKey)
            ? existing.audioFileKey
            : null,
        coverFileKey:
          existing?.coverFileKey &&
          existing.coverFileKey !== merged.coverFileKey &&
          !isCoverReferenced(s, existing.coverFileKey)
            ? existing.coverFileKey
            : null,
      }
    },
    dlMarkSingle: (trackKey, now = Date.now()) => {
      const s = getState()
      const existing = s.tracks.get(trackKey)
      if (!existing) return null
      const updated = { ...existing, isSingle: true, singleAddedAt: now, updatedAt: now }
      s.tracks.set(trackKey, updated)
      return clone(updated)
    },
    dlRemoveSingleAndCollectOrphans: (trackKeys) => {
      const s = getState()
      const now = Date.now()
      for (const trackKey of trackKeys) {
        const existing = s.tracks.get(trackKey)
        if (existing) {
          s.tracks.set(trackKey, { ...existing, isSingle: false, singleAddedAt: null, updatedAt: now })
        }
        for (const task of [...s.tasks.values()]) {
          if (task.trackKey === trackKey && task.targetSingle) {
            if (task.targetCollections.length === 0) s.tasks.delete(task.taskId)
            else s.tasks.set(task.taskId, { ...task, targetSingle: false, updatedAt: now })
          }
        }
      }
      return collectOrphans(s, trackKeys)
    },
    dlUpsertCollection: (col, tracks) => {
      const s = getState()
      s.collections.set(col.collectionId, clone(col))
      let map = s.collectionTracks.get(col.collectionId)
      if (!map) {
        map = new Map()
        s.collectionTracks.set(col.collectionId, map)
      }
      for (const ct of tracks) {
        map.set(ct.trackKey, clone(ct))
      }
    },
    dlGetCollection: (collectionId) => {
      const s = getState()
      const col = s.collections.get(collectionId)
      return col ? computeCollectionSummary(s, col) : null
    },
    dlUpdateCollectionMeta: (collectionId, patch) => {
      const s = getState()
      const col = s.collections.get(collectionId)
      if (!col) return null
      const next: Koda.DownloadV2.DownloadCollectionRecord = {
        ...col,
        name: patch.name !== undefined ? patch.name : col.name,
        preferredQuality: patch.preferredQuality !== undefined ? patch.preferredQuality : col.preferredQuality,
        autoSync: patch.autoSync !== undefined ? patch.autoSync : col.autoSync,
        totalCount: patch.totalCount !== undefined ? patch.totalCount : col.totalCount,
        coverFileKey: 'coverFileKey' in patch && patch.coverFileKey !== undefined ? patch.coverFileKey : col.coverFileKey,
        coverUrl: 'coverUrl' in patch && patch.coverUrl !== undefined ? patch.coverUrl : col.coverUrl,
        updatedAt: Date.now(),
      }
      s.collections.set(collectionId, next)
      return computeCollectionSummary(s, next)
    },
    dlGetCollectionTracks: (collectionId) => {
      const s = getState()
      const map = s.collectionTracks.get(collectionId)
      if (!map) return []
      return [...map.values()]
        .sort((a, b) => a.position - b.position)
        .map((ct) => ({ ...clone(ct), track: s.tracks.get(ct.trackKey) ? clone(s.tracks.get(ct.trackKey)!) : null }))
    },
    dlUpdateCollectionTrackStatus: (collectionId, trackKey, status) => {
      const map = getState().collectionTracks.get(collectionId)
      const row = map?.get(trackKey)
      if (row) map!.set(trackKey, { ...row, status })
    },
    dlFindAutoSyncCollectionByUserListId: (userListId) => {
      const s = getState()
      for (const col of s.collections.values()) {
        if (col.kind === 'user' && col.autoSync && col.sourceListId === userListId) {
          return computeCollectionSummary(s, col)
        }
      }
      return null
    },
    dlRemoveCollectionAndCollectOrphans: (collectionId) => {
      const s = getState()
      const map = s.collectionTracks.get(collectionId)
      const trackKeys = map ? [...map.keys()] : []
      s.collectionTracks.delete(collectionId)
      s.collections.delete(collectionId)
      detachCollectionFromTask(s, collectionId, Date.now())
      return collectOrphans(s, trackKeys)
    },
    dlDetachTrackFromCollectionAndCollectOrphans: (collectionId, trackKey) => {
      const s = getState()
      const map = s.collectionTracks.get(collectionId)
      map?.delete(trackKey)
      const col = s.collections.get(collectionId)
      if (col) s.collections.set(collectionId, { ...col, totalCount: map?.size ?? 0, updatedAt: Date.now() })
      detachCollectionFromTask(s, collectionId, Date.now())
      return collectOrphans(s, [trackKey])
    },
    dlUpsertTask: (task) => {
      const s = getState()
      let existing: Koda.DownloadV2.DownloadTaskRecord | undefined
      for (const t of s.tasks.values()) {
        if (t.trackKey === task.trackKey) {
          existing = t
          break
        }
      }
      if (!existing) {
        const stored = clone(task)
        s.tasks.set(stored.taskId, stored)
        return clone(stored)
      }
      const isActive = existing.status === 'resolving' || existing.status === 'downloading'
      const nextStatus: Koda.DownloadV2.DownloadTaskStatus = isActive
        ? existing.status
        : task.status === 'queued'
          ? 'queued'
          : existing.status
      const merged: Koda.DownloadV2.DownloadTaskRecord = {
        ...existing,
        musicId: task.musicId,
        source: task.source,
        name: task.name,
        singer: task.singer,
        track: task.track,
        requestedQuality: maxQuality(existing.requestedQuality, task.requestedQuality),
        targetSingle: existing.targetSingle || task.targetSingle,
        targetCollections: Array.from(new Set([...existing.targetCollections, ...task.targetCollections])),
        status: nextStatus,
        progressBytes: isActive ? existing.progressBytes : task.progressBytes,
        totalBytes: isActive ? existing.totalBytes : Math.max(existing.totalBytes, task.totalBytes),
        errorMessage: nextStatus === 'queued' ? null : existing.errorMessage,
        retryCount: nextStatus === 'queued' && existing.status === 'failed' ? 0 : existing.retryCount,
        allowCellular: existing.allowCellular || task.allowCellular,
        updatedAt: task.updatedAt,
      }
      s.tasks.set(merged.taskId, merged)
      return clone(merged)
    },
    dlUpdateTaskProgress: (taskId, progressBytes, totalBytes) => {
      const s = getState()
      const t = s.tasks.get(taskId)
      if (t) s.tasks.set(taskId, { ...t, progressBytes, totalBytes, updatedAt: Date.now() })
    },
    dlUpdateTaskStatus: (taskId, patch) => {
      const s = getState()
      const t = s.tasks.get(taskId)
      if (!t) return
      s.tasks.set(taskId, {
        ...t,
        status: patch.status,
        errorMessage: 'errorMessage' in patch && patch.errorMessage !== undefined ? patch.errorMessage : t.errorMessage,
        retryCount: patch.retryCount !== undefined ? patch.retryCount : t.retryCount,
        allowCellular: patch.allowCellular !== undefined ? patch.allowCellular : t.allowCellular,
        progressBytes: patch.progressBytes !== undefined ? patch.progressBytes : t.progressBytes,
        totalBytes: patch.totalBytes !== undefined ? patch.totalBytes : t.totalBytes,
        updatedAt: Date.now(),
      })
    },
    dlDeleteTask: (taskId) => {
      getState().tasks.delete(taskId)
    },
    dlListTasks: () => [...getState().tasks.values()].sort((a, b) => a.createdAt - b.createdAt).map(clone),
    dlResetInterruptedTasks: () => {
      const s = getState()
      let count = 0
      for (const [id, task] of s.tasks.entries()) {
        if (task.status === 'resolving' || task.status === 'downloading') {
          s.tasks.set(id, { ...task, status: 'queued', updatedAt: Date.now() })
          count++
        }
      }
      return count
    },
    saveDownloadedLyric: (id: string, lyricInfo: Koda.Music.LyricInfo) => {
      getState().lyrics.set(id, clone(lyricInfo))
    },
  } satisfies DownloadDbAdapter

  return { db, runInScope, getState }
}

async function createFixture(
  t: TestContext,
  overrides: Partial<DownloadDependencies> = {}
) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-mgr-'))
  const filePool = new GlobalDownloadFilePool(dir)
  await filePool.init()
  const store = createInMemoryMultiScopeDb()
  const manager = new DownloadManager({
    runInScope: store.runInScope,
    db: store.db,
    filePool,
    resolveAudioStream: async () => null,
    getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
    retryDelayMs: 20,
    emitThrottleMs: 20,
    ...overrides,
  })
  t.after(async () => {
    manager.dispose()
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 })
  })
  return { dir, filePool, store, manager }
}

test('task dedup merges single + playlist targets, auto-fallback quality, and Review Focus #2 preserves lower-quality file on upgrade failure', async (t) => {
  const fakePlaceholder = Buffer.from('manager-placeholder-audio-stub')
  const placeholderHash = createHash('sha256').update(fakePlaceholder).digest('hex')
  KNOWN_ERROR_AUDIO_HASHES.add(placeholderHash)
  t.after(() => {
    KNOWN_ERROR_AUDIO_HASHES.delete(placeholderHash)
  })

  const track1 = makeTrack('tx', 't1', 'Song One', 'https://example.com/t1.jpg')
  const track2 = makeTrack('tx', 't2', 'Song Two')
  const t1Key = buildDownloadTrackKey(track1)
  const t2Key = buildDownloadTrackKey(track2)
  const t1Bytes128 = Buffer.from('track1-valid-128k-audio-bytes')
  const t2Bytes320 = Buffer.from('track2-valid-320k-audio-bytes')

  let t1Mode: '128k' | 'placeholder' | 'reject' = '128k'
  const t1UpgradeCalls: string[] = []
  const t2Calls: string[] = []
  const t2Gate = createDeferred<void>()
  let t2GateHit = false

  const { filePool, manager } = await createFixture(t, {
    fetchCover: async () => ({ bytes: Buffer.from('jpeg-cover'), ext: 'jpg' }),
    fetchLyric: async (track) => ({ name: track.name, singer: track.singer, interval: '03:30', lyric: '[00:00.00]hello' }),
    resolveAudioStream: async (track, quality) => {
      if (track.meta.musicId === 't1') {
        if (t1Mode === '128k') {
          return { stream: bufferStream(t1Bytes128), ext: 'mp3', actualQuality: '128k', totalBytes: t1Bytes128.byteLength }
        }
        t1UpgradeCalls.push(quality)
        if (t1Mode === 'placeholder') {
          return { stream: bufferStream(fakePlaceholder), ext: quality === 'flac' ? 'flac' : 'mp3', actualQuality: quality }
        }
        throw new Error('network error')
      }
      if (track.meta.musicId === 't2') {
        t2Calls.push(quality)
        if (!t2GateHit) {
          t2GateHit = true
          await t2Gate.promise
        }
        if (quality === 'flac') return null
        if (quality === '320k') {
          return { stream: bufferStream(t2Bytes320), ext: 'mp3', actualQuality: '320k', totalBytes: t2Bytes320.byteLength }
        }
      }
      return null
    },
  })

  // 1. Enqueue Track 1 as 128k single -> completes with actualQuality='128k'
  await manager.enqueueTracks('default', { tracks: [track1], quality: '128k', asSingle: true })
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.singles.length === 1 && ov.tasks.length === 0
  }, 4000, 'track1 128k complete')

  const ov1 = await manager.getOverview('default')
  assert.equal(ov1.singles[0].actualQuality, '128k')
  assert.equal(ov1.singles[0].hasLyric, true)
  assert.ok(ov1.singles[0].coverFileKey)
  assert.equal(await filePool.hasFile('audio', ov1.singles[0].audioFileKey), true)
  const original128Path = filePool.resolvePath('audio', ov1.singles[0].audioFileKey)!
  assert.deepEqual(await fs.readFile(original128Path), t1Bytes128)

  // 2a. Review Focus #2: upgrade to 'flac' returning placeholder error audio fails & preserves 128k file
  t1Mode = 'placeholder'
  await manager.enqueueTracks('default', { tracks: [track1], quality: 'flac', asSingle: true })
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.tasks.length === 1 && ov.tasks[0].status === 'failed'
  }, 4000, 'track1 upgrade placeholder failed')

  const ovPlaceholder = await manager.getOverview('default')
  assert.equal(ovPlaceholder.singles[0].actualQuality, '128k')
  assert.deepEqual(await fs.readFile(original128Path), t1Bytes128)
  assert.ok(t1UpgradeCalls.includes('flac'))
  assert.equal(ovPlaceholder.tasks[0].retryCount, 3)

  // 2b. Review Focus #2: upgrade to 'flac' rejecting also fails & preserves 128k file
  t1Mode = 'reject'
  await manager.retryTask('default', ovPlaceholder.tasks[0].taskId)
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.tasks.length === 1 && ov.tasks[0].status === 'failed'
  }, 4000, 'track1 upgrade reject failed')
  assert.equal((await manager.getOverview('default')).singles[0].actualQuality, '128k')
  assert.deepEqual(await fs.readFile(original128Path), t1Bytes128)

  // Clean up Track 1's failed task so it doesn't interfere with assertions
  await manager.cancelTask('default', ovPlaceholder.tasks[0].taskId)

  // 4. Enqueue Track 2 as single ('320k') AND playlist ('flac') concurrently -> fetched once at 'flac', falls back to '320k'
  await manager.enqueueTracks('default', { tracks: [track2], quality: '320k', asSingle: true })
  await waitFor(() => t2GateHit, 4000, 't2 stream started')
  await manager.enqueueCollection('default', {
    collection: {
      collectionId: 'online:tx:col1',
      kind: 'online',
      sourceListId: 'col1',
      sourcePlatform: 'tx',
      name: 'Playlist 1',
    },
    tracks: [track2],
    quality: 'flac',
  })
  // Release gate so the active attempt completes; upgraded request should fetch flac -> fallback 320k
  t2Gate.resolve()
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.tasks.length === 0 && ov.singles.some((s) => s.trackKey === t2Key)
  }, 4000, 'track2 merged complete')

  const colTracks = await manager.getCollectionTracks('default', 'online:tx:col1')
  assert.equal(colTracks.length, 1)
  assert.equal(colTracks[0].status, 'completed')
  assert.equal(colTracks[0].track?.isSingle, true)
  assert.equal(colTracks[0].track?.actualQuality, '320k')
  assert.ok(t2Calls.includes('flac'))
  assert.ok(t2Calls.includes('320k'))

  // Also test fresh concurrent enqueue BEFORE dispatch: only 1 active stream fetched once at 'flac' -> fallback '320k'
  const track3 = makeTrack('tx', 't3', 'Song Three')
  const t3Calls: string[] = []
  const t3Manager = await createFixture(t, {
    resolveAudioStream: async (_track, quality) => {
      t3Calls.push(quality)
      if (quality === 'flac') return null
      if (quality === '320k') {
        const b = Buffer.from('track3-320k')
        return { stream: bufferStream(b), ext: 'mp3', actualQuality: '320k', totalBytes: b.byteLength }
      }
      return null
    },
  })
  t3Manager.manager.notifyForegroundPlaybackActive(true)
  await t3Manager.manager.enqueueTracks('default', { tracks: [track3], quality: '320k', asSingle: true })
  await t3Manager.manager.enqueueCollection('default', {
    collection: { collectionId: 'online:tx:col3', kind: 'online', sourceListId: 'col3', name: 'PL3' },
    tracks: [track3],
    quality: 'flac',
  })
  assert.equal((await t3Manager.manager.getOverview('default')).tasks.length, 1)
  t3Manager.manager.notifyForegroundPlaybackActive(false)
  await waitFor(async () => (await t3Manager.manager.getOverview('default')).tasks.length === 0, 4000, 't3 done')
  assert.deepEqual(t3Calls, ['flac', '320k'])
  const col3Tracks = await t3Manager.manager.getCollectionTracks('default', 'online:tx:col3')
  assert.equal(col3Tracks[0].status, 'completed')
  assert.equal(col3Tracks[0].track?.isSingle, true)
  assert.equal(col3Tracks[0].track?.actualQuality, '320k')
  assert.equal(t1Key, 'tx:t1')
})

test('same-quality fallback during upgrade finishes in 1 attempt without overwriting and re-queues only if requestedQuality increased', async (t) => {
  const track = makeTrack('kw', 'sq1', 'Same Quality')
  const trackKey = buildDownloadTrackKey(track)
  const originalBytes = Buffer.from('original-128k-audio')
  const returnedBytes = Buffer.from('returned-same-128k-audio')
  let attempts = 0
  let mode: 'initial' | 'same-fallback' | 'bumped' = 'initial'
  let bumpedOnce = false

  const { filePool, store, manager } = await createFixture(t, {
    resolveAudioStream: async (_track, quality) => {
      attempts++
      if (mode === 'initial') {
        return { stream: bufferStream(originalBytes), ext: 'mp3', actualQuality: '128k', totalBytes: originalBytes.byteLength }
      }
      if (mode === 'bumped' && !bumpedOnce) {
        bumpedOnce = true
        // Simulate concurrent enqueue bumping task.requestedQuality from 'flac' to 'flac24bit'
        await store.runInScope('default', () => {
          const task = store.db.dlListTasks()[0]
          if (task) {
            store.db.dlUpsertTask({ ...task, requestedQuality: 'flac24bit', updatedAt: Date.now() })
          }
        })
        return { stream: bufferStream(returnedBytes), ext: 'mp3', actualQuality: '128k', totalBytes: returnedBytes.byteLength }
      }
      if (mode === 'bumped' && quality === 'flac24bit') {
        const hi = Buffer.from('upgraded-flac24bit-audio')
        return { stream: bufferStream(hi), ext: 'flac', actualQuality: 'flac24bit', totalBytes: hi.byteLength }
      }
      return { stream: bufferStream(returnedBytes), ext: 'mp3', actualQuality: '128k', totalBytes: returnedBytes.byteLength }
    },
  })

  await manager.enqueueTracks('default', { tracks: [track], quality: '128k', asSingle: true })
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'initial 128k')
  const originalKey = (await manager.getOverview('default')).singles[0].audioFileKey
  const originalPath = filePool.resolvePath('audio', originalKey)!

  // Case 1: Upgrade to flac where upstream returns 128k -> binds targets and deletes task in 1 attempt
  attempts = 0
  mode = 'same-fallback'
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'user:sq', kind: 'user', sourceListId: 'sq', name: 'SQ' },
    tracks: [track],
    quality: 'flac',
  })
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'same-fallback finished')
  assert.equal(attempts, 1)
  assert.deepEqual(await fs.readFile(originalPath), originalBytes)
  assert.equal((await manager.getCollectionTracks('default', 'user:sq'))[0].status, 'completed')
  assert.equal((await manager.getOverview('default')).singles[0].actualQuality, '128k')

  // Case 2: While upgrading to flac, requestedQuality is bumped to flac24bit -> re-queues and upgrades!
  attempts = 0
  mode = 'bumped'
  await manager.enqueueTracks('default', { tracks: [track], quality: 'flac', asSingle: true })
  await waitFor(async () => {
    const tRec = await store.runInScope('default', () => store.db.dlGetTrack(trackKey))
    return tRec?.actualQuality === 'flac24bit' && (await manager.getOverview('default')).tasks.length === 0
  }, 4000, 'bumped upgrade complete')
  assert.equal(attempts, 2)
  // Old 128k file key released from filePool after atomic replacement
  assert.equal(await filePool.hasFile('audio', originalKey), false)
})

test('upgrade success atomically replaces lower-quality file and keeps old file if another scope still retains it', async (t) => {
  const track = makeTrack('tx', 'upg1', 'Upgrade Me')
  const bytes128 = Buffer.from('upg-128k')
  const bytesFlac = Buffer.from('upg-flac-lossless')
  let returnFlac = false

  const { filePool, manager } = await createFixture(t, {
    resolveAudioStream: async () => {
      const b = returnFlac ? bytesFlac : bytes128
      return { stream: bufferStream(b), ext: returnFlac ? 'flac' : 'mp3', actualQuality: returnFlac ? 'flac' : '128k', totalBytes: b.byteLength }
    },
  })

  await manager.enqueueTracks('devA', { tracks: [track], quality: '128k', asSingle: true })
  await waitFor(async () => (await manager.getOverview('devA')).tasks.length === 0, 4000, 'devA 128k')
  const oldKey = (await manager.getOverview('devA')).singles[0].audioFileKey

  // devB reuses devA's 128k file
  await manager.enqueueTracks('devB', { tracks: [track], quality: '128k', asSingle: true })
  assert.equal((await manager.getOverview('devB')).singles[0].audioFileKey, oldKey)

  // devA upgrades to flac -> devA gets flac, old 128k file stays on disk because devB holds a ref
  returnFlac = true
  await manager.enqueueTracks('devA', { tracks: [track], quality: 'flac', asSingle: true })
  await waitFor(async () => (await manager.getOverview('devA')).singles[0].actualQuality === 'flac', 4000, 'devA flac')

  assert.equal(await filePool.hasFile('audio', oldKey), true)
  const newKey = (await manager.getOverview('devA')).singles[0].audioFileKey
  assert.notEqual(newKey, oldKey)
  assert.equal(await filePool.hasFile('audio', newKey), true)
  assert.deepEqual(await fs.readFile(filePool.resolvePath('audio', newKey)!), bytesFlac)

  // Once devB removes its single, oldKey is unlinked
  await manager.removeSingleTracks('devB', [buildDownloadTrackKey(track)])
  assert.equal(await filePool.hasFile('audio', oldKey), false)
  assert.equal(await filePool.hasFile('audio', newKey), true)
})

test('in-flight removeSingleTracks never resurrects isSingle (single-only and shared with collection)', async (t) => {
  const trackSolo = makeTrack('tx', 'rm1', 'Solo Remove')
  const trackShared = makeTrack('tx', 'rm2', 'Shared Remove')
  const soloKey = buildDownloadTrackKey(trackSolo)
  const sharedKey = buildDownloadTrackKey(trackShared)
  const soloGate = createDeferred<void>()
  const sharedGate = createDeferred<void>()
  const soloStarted = createDeferred<void>()
  const sharedStarted = createDeferred<void>()

  const { filePool, store, manager } = await createFixture(t, {
    resolveAudioStream: async (track) => {
      if (track.meta.musicId === 'rm1') {
        soloStarted.resolve()
        await soloGate.promise
        return { stream: bufferStream(Buffer.from('solo-bytes')), ext: 'mp3', actualQuality: '320k' }
      }
      if (track.meta.musicId === 'rm2') {
        sharedStarted.resolve()
        await sharedGate.promise
        return { stream: bufferStream(Buffer.from('shared-bytes')), ext: 'mp3', actualQuality: '320k' }
      }
      return null
    },
  })

  // Solo single removed while in flight
  await manager.enqueueTracks('default', { tracks: [trackSolo], quality: '320k', asSingle: true })
  await soloStarted.promise
  await manager.removeSingleTracks('default', [soloKey])
  soloGate.resolve()
  await new Promise((r) => setTimeout(r, 80))

  const ovSolo = await manager.getOverview('default')
  assert.equal(ovSolo.singles.length, 0)
  assert.equal(ovSolo.tasks.length, 0)
  assert.equal(await store.runInScope('default', () => store.db.dlGetTrack(soloKey)), null)
  assert.equal(await filePool.hasFile('audio', buildAudioFileKey(soloKey, '320k', 'mp3')), false)

  // Shared track (single + collection): removeSingleTracks clears isSingle while collection download continues
  await manager.enqueueTracks('default', { tracks: [trackShared], quality: '320k', asSingle: true })
  await sharedStarted.promise
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'user:keep', kind: 'user', sourceListId: 'keep', name: 'Keep' },
    tracks: [trackShared],
    quality: '320k',
  })
  await manager.removeSingleTracks('default', [sharedKey])
  sharedGate.resolve()
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'shared col done')

  const ovShared = await manager.getOverview('default')
  assert.equal(ovShared.singles.length, 0)
  const sharedRec = await store.runInScope('default', () => store.db.dlGetTrack(sharedKey))
  assert.ok(sharedRec)
  assert.equal(sharedRec!.isSingle, false)
  assert.equal((await manager.getCollectionTracks('default', 'user:keep'))[0].status, 'completed')
})

test('enqueueCollection rejects LIST_IDS.DEFAULT and LIST_IDS.LAST_PLAYED regardless of autoSync', async (t) => {
  const { manager } = await createFixture(t)
  const track = makeTrack('tx', 'rej1')

  for (const sourceListId of [LIST_IDS.DEFAULT, LIST_IDS.LAST_PLAYED]) {
    for (const autoSync of [false, true]) {
      await assert.rejects(
        manager.enqueueCollection('default', {
          collection: {
            collectionId: `user:${sourceListId}`,
            kind: 'user',
            sourceListId,
            name: 'Forbidden',
          },
          tracks: [track],
          quality: '320k',
          autoSync,
        }),
        /cannot be downloaded/i
      )
    }
  }
  assert.equal((await manager.getOverview('default')).collections.length, 0)
  assert.equal((await manager.getOverview('default')).tasks.length, 0)
})

test('disk space below 200 MiB pauses queued and active tasks with disk space message and notifies listeners', async (t) => {
  let freeBytes = 10 * 1024 * 1024 * 1024
  const notifications: Koda.DownloadV2.DownloadOverview[] = []
  const started = createDeferred<void>()
  const gate = createDeferred<void>()

  const { manager } = await createFixture(t, {
    getFreeDiskBytes: async () => freeBytes,
    resolveAudioStream: async (_track, _q, signal) => {
      started.resolve()
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new Error('aborted'))
        if (signal.aborted) return onAbort()
        signal.addEventListener('abort', onAbort, { once: true })
        gate.promise.then(resolve, reject)
      })
      return { stream: bufferStream(Buffer.from('never')), ext: 'mp3', actualQuality: '128k' }
    },
  })

  manager.onDownloadEvent((_scope, event) => {
    if (event.type === 'overview_reset') notifications.push(event.overview)
  })

  // Case 1: Enqueue while disk space already < 200 MiB
  freeBytes = 100 * 1024 * 1024
  await manager.enqueueTracks('default', { tracks: [makeTrack('tx', 'd1'), makeTrack('tx', 'd2')], quality: '128k', asSingle: true })
  const ovLow = await manager.getOverview('default')
  assert.equal(ovLow.tasks.length, 2)
  assert.ok(ovLow.tasks.every((task) => task.status === 'paused'))
  assert.ok(ovLow.tasks.every((task) => task.errorMessage === '存储空间不足，已暂停下载'))
  assert.ok(notifications.some((ov) => ov.tasks.some((task) => task.status === 'paused' && task.errorMessage === '存储空间不足，已暂停下载')))

  // Case 2: Active task gets paused when next task triggers low disk check
  freeBytes = 10 * 1024 * 1024 * 1024
  await manager.resumeTask('default', ovLow.tasks[0].taskId)
  await started.promise
  freeBytes = 50 * 1024 * 1024
  await manager.enqueueTracks('default', { tracks: [makeTrack('tx', 'd3')], quality: '128k', asSingle: true })
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.tasks.every((task) => task.status === 'paused')
  }, 4000, 'all paused on low disk')
  gate.resolve()
  assert.ok((await manager.getOverview('default')).tasks.every((task) => task.errorMessage === '存储空间不足，已暂停下载'))
})

test('multi-scope Round-Robin enforces global maxConcurrent = 3 fairly across active scopes', async (t) => {
  let inFlight = 0
  let maxObserved = 0
  const activeScopes: string[] = []
  const gates: Array<{ musicId: string; gate: ReturnType<typeof createDeferred<void>> }> = []

  const { manager } = await createFixture(t, {
    maxConcurrent: 3,
    resolveAudioStream: async (track) => {
      inFlight++
      maxObserved = Math.max(maxObserved, inFlight)
      activeScopes.push(track.meta.musicId)
      const gate = createDeferred<void>()
      gates.push({ musicId: track.meta.musicId, gate })
      await gate.promise
      inFlight--
      return { stream: bufferStream(Buffer.from(`bytes-${track.meta.musicId}`)), ext: 'mp3', actualQuality: '128k' }
    },
  })

  manager.notifyForegroundPlaybackActive(true)
  await manager.enqueueTracks('scopeA', {
    tracks: [makeTrack('tx', 'A1'), makeTrack('tx', 'A2'), makeTrack('tx', 'A3')],
    quality: '128k',
    asSingle: true,
  })
  await manager.enqueueTracks('scopeB', {
    tracks: [makeTrack('tx', 'B1'), makeTrack('tx', 'B2'), makeTrack('tx', 'B3')],
    quality: '128k',
    asSingle: true,
  })
  manager.notifyForegroundPlaybackActive(false)

  await waitFor(() => gates.length === 3, 4000, '3 concurrent slots filled')
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(maxObserved, 3)
  assert.equal(gates.length, 3)
  // Fair Round-Robin: first 3 must include both scopeA and scopeB
  assert.ok(activeScopes.slice(0, 3).some((id) => id.startsWith('A')))
  assert.ok(activeScopes.slice(0, 3).some((id) => id.startsWith('B')))

  for (const g of gates) g.gate.resolve()
  await waitFor(async () => {
    const a = await manager.getOverview('scopeA')
    const b = await manager.getOverview('scopeB')
    return a.tasks.length + b.tasks.length === 6 - 3 && gates.length === 6
  }, 4000, 'remaining 3 started').catch(() => {})
  while (gates.length < 6) {
    for (const g of gates) g.gate.resolve()
    await new Promise((r) => setTimeout(r, 10))
  }
  for (const g of gates) g.gate.resolve()
  await waitFor(async () => {
    const a = await manager.getOverview('scopeA')
    const b = await manager.getOverview('scopeB')
    return a.singles.length === 3 && b.singles.length === 3 && a.tasks.length === 0 && b.tasks.length === 0
  }, 4000, 'all 6 done')
  assert.equal(maxObserved, 3)
})

test('foreground playback yield defers new dispatches and safety ceiling prevents starvation', async (t) => {
  let started = 0
  const { manager } = await createFixture(t, {
    foregroundDeferMaxMs: 120,
    resolveAudioStream: async () => {
      started++
      return { stream: bufferStream(Buffer.from('fg-bytes')), ext: 'mp3', actualQuality: '128k' }
    },
  })

  manager.notifyForegroundPlaybackActive(true)
  await manager.enqueueTracks('default', { tracks: [makeTrack('tx', 'fg1')], quality: '128k', asSingle: true })
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(started, 0)

  // Safety ceiling fires at ~120ms even though foregroundPlaybackActive is still true
  await waitFor(() => started === 1, 2000, 'safety ceiling dispatches task')
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 2000, 'fg1 done')
  manager.notifyForegroundPlaybackActive(false)
})

test('upgradeCollectionQuality never downgrades higher quality and retryCollectionFailed binds collectionId', async (t) => {
  const tLow = makeTrack('tx', 'u_low')
  const tHigh = makeTrack('tx', 'u_high')
  const tFail = makeTrack('tx', 'u_fail')
  let failOnce = true

  const { store, manager } = await createFixture(t, {
    resolveAudioStream: async (track, quality) => {
      if (track.meta.musicId === 'u_fail' && failOnce) {
        throw new Error('temporary failure')
      }
      const b = Buffer.from(`${track.meta.musicId}-${quality}`)
      return { stream: bufferStream(b), ext: quality.startsWith('flac') ? 'flac' : 'mp3', actualQuality: quality, totalBytes: b.byteLength }
    },
  })

  // Seed tHigh at flac24bit
  await manager.enqueueTracks('default', { tracks: [tHigh], quality: 'flac24bit', asSingle: true })
  await waitFor(async () => (await manager.getOverview('default')).singles.length === 1, 4000, 'tHigh seeded')

  // Enqueue collection at 128k containing tLow, tHigh, tFail
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'user:mix', kind: 'user', sourceListId: 'mix', name: 'Mix' },
    tracks: [tLow, tHigh, tFail],
    quality: '128k',
  })
  await waitFor(async () => {
    const colTracks = await manager.getCollectionTracks('default', 'user:mix')
    return colTracks.find((c) => c.trackKey === 'tx:u_low')?.status === 'completed' &&
      colTracks.find((c) => c.trackKey === 'tx:u_fail')?.status === 'failed'
  }, 4000, 'mix initial settled')

  // Simulate an existing failed task for tFail that lacks 'user:mix' in targetCollections
  await store.runInScope('default', () => {
    const task = store.db.dlListTasks().find((x) => x.trackKey === 'tx:u_fail')!
    store.db.dlUpdateTaskStatus(task.taskId, { status: 'failed', errorMessage: 'old fail' })
    // Overwrite targets directly to simulate missing binding
    store.getState('default').tasks.set(task.taskId, { ...task, targetCollections: [] })
  })

  // retryCollectionFailed must re-bind 'user:mix' and complete tFail
  failOnce = false
  await manager.retryCollectionFailed('default', 'user:mix')
  await waitFor(async () => {
    const colTracks = await manager.getCollectionTracks('default', 'user:mix')
    return colTracks.find((c) => c.trackKey === 'tx:u_fail')?.status === 'completed'
  }, 4000, 'tFail retried and completed')

  // upgradeCollectionQuality to 'flac' upgrades tLow & tFail but NEVER downgrades tHigh (flac24bit)
  await manager.upgradeCollectionQuality('default', 'user:mix', 'flac')
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'upgrade done')

  const colTracks = await manager.getCollectionTracks('default', 'user:mix')
  assert.equal(colTracks.find((c) => c.trackKey === 'tx:u_low')?.track?.actualQuality, 'flac')
  assert.equal(colTracks.find((c) => c.trackKey === 'tx:u_fail')?.track?.actualQuality, 'flac')
  assert.equal(colTracks.find((c) => c.trackKey === 'tx:u_high')?.track?.actualQuality, 'flac24bit')
  assert.equal((await store.runInScope('default', () => store.db.dlGetCollection('user:mix')))?.preferredQuality, 'flac')
})

test('init() resets interrupted tasks, cleans orphan .part files, and resumes Round-Robin pump', async (t) => {
  const { dir, filePool, store, manager } = await createFixture(t, {
    resolveAudioStream: async (track) => {
      const b = Buffer.from(`recovered-${track.meta.musicId}`)
      return { stream: bufferStream(b), ext: 'mp3', actualQuality: '320k', totalBytes: b.byteLength }
    },
  })

  const trackA = makeTrack('tx', 'recA')
  const trackB = makeTrack('tx', 'recB')
  await filePool.setAccountHasPendingTasks('accA', true)
  await filePool.setAccountHasPendingTasks('accB', true)

  await store.runInScope('accA', () => {
    store.db.dlUpsertTask({
      taskId: 'task-a',
      trackKey: buildDownloadTrackKey(trackA),
      musicId: 'recA',
      source: 'tx',
      name: trackA.name,
      singer: trackA.singer,
      track: trackA,
      requestedQuality: '320k',
      targetSingle: true,
      targetCollections: [],
      status: 'downloading',
      progressBytes: 12,
      totalBytes: 100,
      retryCount: 0,
      allowCellular: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  await store.runInScope('accB', () => {
    store.db.dlUpsertTask({
      taskId: 'task-b',
      trackKey: buildDownloadTrackKey(trackB),
      musicId: 'recB',
      source: 'tx',
      name: trackB.name,
      singer: trackB.singer,
      track: trackB,
      requestedQuality: '320k',
      targetSingle: true,
      targetCollections: [],
      status: 'resolving',
      progressBytes: 0,
      totalBytes: 0,
      retryCount: 0,
      allowCellular: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  })

  const orphanPart = path.join(dir, 'orphan.part')
  await fs.writeFile(orphanPart, 'stale')

  await manager.init()
  await assert.rejects(fs.stat(orphanPart), { code: 'ENOENT' })
  await waitFor(async () => {
    const a = await manager.getOverview('accA')
    const b = await manager.getOverview('accB')
    return a.singles.length === 1 && b.singles.length === 1 && a.tasks.length === 0 && b.tasks.length === 0
  }, 4000, 'init recovered both scopes')
  assert.deepEqual(filePool.getActiveAccounts(), [])
})

test('zero-network adoption via existing filePool entry and shared cache promotion', async (t) => {
  let resolveCalls = 0
  const { dir, manager } = await createFixture(t, {
    findSharedCacheAudio: async (track) => {
      if (track.meta.musicId !== 'sc1') return null
      const p = path.join(dir, 'shared-src.flac')
      await fs.writeFile(p, Buffer.from('shared-cache-flac-payload'))
      return { filePath: p, quality: 'flac', ext: 'flac' }
    },
    resolveAudioStream: async () => {
      resolveCalls++
      return null
    },
  })

  const track = makeTrack('tx', 'sc1')
  await manager.enqueueTracks('devA', { tracks: [track], quality: '320k', asSingle: true })
  assert.equal(resolveCalls, 0)
  assert.equal((await manager.getOverview('devA')).singles[0].actualQuality, 'flac')

  // Second device reuses filePool entry with zero network calls
  await manager.enqueueTracks('devB', { tracks: [track], quality: 'flac', asSingle: true })
  assert.equal(resolveCalls, 0)
  assert.equal((await manager.getOverview('devB')).singles[0].actualQuality, 'flac')
})

test('pause, resume, detachTrackFromCollection, removeCollection, and concurrent higher-quality commit safety', async (t) => {
  const track1 = makeTrack('tx', 'c1')
  const track2 = makeTrack('tx', 'c2')
  const slowStarted = createDeferred<void>()
  const slowGate = createDeferred<void>()

  const { store, manager } = await createFixture(t, {
    resolveAudioStream: async (track, quality) => {
      if (track.meta.musicId === 'c1' && quality === '320k') {
        slowStarted.resolve()
        await slowGate.promise
        return { stream: bufferStream(Buffer.from('slow-320k')), ext: 'mp3', actualQuality: '320k' }
      }
      const b = Buffer.from(`${track.meta.musicId}-${quality}`)
      return { stream: bufferStream(b), ext: 'flac', actualQuality: quality }
    },
  })

  // Concurrent higher-quality commit wins over slower 320k download
  await manager.enqueueTracks('default', { tracks: [track1], quality: '320k', asSingle: true })
  await slowStarted.promise
  await store.runInScope('default', () => {
    store.db.dlUpsertTrack({
      trackKey: buildDownloadTrackKey(track1),
      musicId: 'c1',
      source: 'tx',
      name: track1.name,
      singer: track1.singer,
      track: track1,
      isSingle: true,
      requestedQuality: 'flac',
      actualQuality: 'flac',
      audioFileKey: buildAudioFileKey(buildDownloadTrackKey(track1), 'flac', 'flac'),
      audioExt: 'flac',
      audioSizeBytes: 999,
      hasLyric: false,
      singleAddedAt: Date.now(),
      downloadedAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  slowGate.resolve()
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'c1 settled')
  assert.equal((await manager.getOverview('default')).singles[0].actualQuality, 'flac')

  // Collection detach & remove
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'user:rmcol', kind: 'user', sourceListId: 'rmcol', name: 'RmCol' },
    tracks: [track2],
    quality: 'flac',
  })
  await waitFor(async () => (await manager.getCollectionTracks('default', 'user:rmcol'))[0]?.status === 'completed', 4000, 'c2 done')
  await manager.detachTrackFromCollection('default', 'user:rmcol', buildDownloadTrackKey(track2))
  assert.equal((await manager.getCollectionTracks('default', 'user:rmcol')).length, 0)
  assert.equal(await store.runInScope('default', () => store.db.dlGetTrack(buildDownloadTrackKey(track2))), null)
  await manager.removeCollection('default', 'user:rmcol')
  assert.equal((await manager.getOverview('default')).collections.length, 0)
  assert.equal(qualityRank('flac'), 3)
})

test('pauseTask all and resumeTask all', async (t) => {
  const { manager } = await createFixture(t, {
    resolveAudioStream: async (_track, quality) => {
      const b = Buffer.from(`ok-${quality}`)
      return { stream: bufferStream(b), ext: 'mp3', actualQuality: quality }
    },
  })

  manager.notifyForegroundPlaybackActive(true)
  await manager.enqueueTracks('default', { tracks: [makeTrack('tx', 'p1'), makeTrack('tx', 'p2')], quality: '128k', asSingle: true })
  await manager.pauseTask('default', 'all')
  assert.ok((await manager.getOverview('default')).tasks.every((task) => task.status === 'paused'))
  await manager.resumeTask('default', 'all')
  manager.notifyForegroundPlaybackActive(false)
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.singles.length === 2 && ov.tasks.length === 0
  }, 4000, 'resumed all done')
})

test('concurrent pauseTask while pumpOnce awaits runInScope leaves task paused and never invokes resolveAudioStream', async (t) => {
  const track = makeTrack('tx', 'race-pause')
  let resolveCalls = 0
  let armGate = false
  let scopeCallsAfterArm = 0
  const claimEntered = createDeferred<void>()
  const claimGate = createDeferred<void>()

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-mgr-race-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const filePool = new GlobalDownloadFilePool(dir)
  await filePool.init()
  const store = createInMemoryMultiScopeDb()

  const manager = new DownloadManager({
    runInScope: async (scope, fn) => {
      if (armGate) {
        scopeCallsAfterArm++
        // Call #1 in pumpOnce scans queued tasks; call #2 claims the task and sets status='resolving'.
        if (scopeCallsAfterArm === 2) {
          claimEntered.resolve()
          await claimGate.promise
        }
      }
      return store.runInScope(scope, fn)
    },
    db: store.db,
    filePool,
    resolveAudioStream: async () => {
      resolveCalls++
      return { stream: bufferStream(Buffer.from('should-not-run')), ext: 'mp3', actualQuality: '128k' }
    },
    getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
    retryDelayMs: 20,
    emitThrottleMs: 20,
  })
  t.after(() => manager.dispose())

  manager.notifyForegroundPlaybackActive(true)
  await manager.enqueueTracks('default', { tracks: [track], quality: '128k', asSingle: true })
  const taskId = (await manager.getOverview('default')).tasks[0].taskId

  // Arm gate right as pumpOnce starts via notifyForegroundPlaybackActive(false)
  armGate = true
  manager.notifyForegroundPlaybackActive(false)
  await claimEntered.promise

  // Pause concurrently while pumpOnce's claim runInScope is still waiting.
  await manager.pauseTask('default', taskId)
  claimGate.resolve()
  await new Promise((r) => setTimeout(r, 60))

  const ov = await manager.getOverview('default')
  assert.equal(ov.tasks.length, 1)
  assert.equal(ov.tasks[0].status, 'paused')
  assert.equal(resolveCalls, 0)
})

test('writeTempFileFromStream destroys readable stream on non-abort fs.open and handle.write errors', async (t) => {
  const origOpen = fs.open
  t.after(() => {
    fs.open = origOpen
  })

  // Case 1: fs.open fails with ENOSPC
  const openErrorStream = new Readable({ read() {} })
  let openAttempts = 0
  fs.open = (async (...args: Parameters<typeof fs.open>) => {
    if (String(args[0]).endsWith('.part')) {
      openAttempts++
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    }
    return origOpen(...args)
  }) as typeof fs.open

  const { manager: mgrOpen } = await createFixture(t, {
    retryDelayMs: 5000,
    resolveAudioStream: async () => {
      if (openAttempts === 0) {
        return { stream: openErrorStream, ext: 'mp3', actualQuality: '128k' }
      }
      throw new Error('stop')
    },
  })
  await mgrOpen.enqueueTracks('default', { tracks: [makeTrack('tx', 'enospc-open')], quality: '128k', asSingle: true })
  await waitFor(() => openAttempts === 1, 4000, 'fs.open error triggered')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(openErrorStream.destroyed, true)

  // Case 2: handle.write fails with ENOSPC mid-stream
  const writeErrorStream = new Readable({
    read() {
      this.push(Buffer.from('chunk-data'))
      // Keep stream open without pushing null so only explicit destroy() closes it.
    },
  })
  let writeAttempts = 0
  fs.open = (async (...args: Parameters<typeof fs.open>) => {
    const fileHandle = await origOpen(...args)
    if (String(args[0]).endsWith('.part')) {
      const origWrite = fileHandle.write.bind(fileHandle)
      fileHandle.write = (async () => {
        writeAttempts++
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      }) as typeof origWrite
    }
    return fileHandle
  }) as typeof fs.open

  const { manager: mgrWrite } = await createFixture(t, {
    retryDelayMs: 5000,
    resolveAudioStream: async () => {
      if (writeAttempts === 0) {
        return { stream: writeErrorStream, ext: 'mp3', actualQuality: '128k' }
      }
      throw new Error('stop')
    },
  })
  await mgrWrite.enqueueTracks('default', { tracks: [makeTrack('tx', 'enospc-write')], quality: '128k', asSingle: true })
  await waitFor(() => writeAttempts === 1, 4000, 'handle.write error triggered')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(writeErrorStream.destroyed, true)
})

test('async DB adapter: concurrent removeSingleTracks during runWorker commit never resurrects isSingle', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-mgr-async-commit-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const filePool = new GlobalDownloadFilePool(dir)
  await filePool.init()
  const store = createInMemoryMultiScopeDb()
  const track = makeTrack('tx', 'async-race-single')
  const trackKey = buildDownloadTrackKey(track)

  let progressSaved = false
  let commitListTasksIntercepted = false
  const commitListTasksEntered = createDeferred<void>()
  const commitGate = createDeferred<void>()

  const asyncDb: DownloadDbAdapter = {
    dlGetOverview: async () => store.db.dlGetOverview(),
    dlTotalTrackCount: async () => store.db.dlTotalTrackCount(),
    dlGetTrack: async (key) => {
      await Promise.resolve()
      return store.db.dlGetTrack(key)
    },
    dlUpsertTrack: async (record) => store.db.dlUpsertTrack(record),
    dlMarkSingle: async (key, now) => store.db.dlMarkSingle(key, now),
    dlRemoveSingleAndCollectOrphans: async (keys) => store.db.dlRemoveSingleAndCollectOrphans(keys),
    dlUpsertCollection: async (col, tracks) => store.db.dlUpsertCollection(col, tracks),
    dlGetCollection: async (id) => store.db.dlGetCollection(id),
    dlUpdateCollectionMeta: async (id, patch) => store.db.dlUpdateCollectionMeta(id, patch),
    dlGetCollectionTracks: async (id) => store.db.dlGetCollectionTracks(id),
    dlUpdateCollectionTrackStatus: async (cid, key, status) =>
      store.db.dlUpdateCollectionTrackStatus(cid, key, status),
    dlFindAutoSyncCollectionByUserListId: async (id) => store.db.dlFindAutoSyncCollectionByUserListId(id),
    dlRemoveCollectionAndCollectOrphans: async (id) => store.db.dlRemoveCollectionAndCollectOrphans(id),
    dlDetachTrackFromCollectionAndCollectOrphans: async (cid, key) =>
      store.db.dlDetachTrackFromCollectionAndCollectOrphans(cid, key),
    dlUpsertTask: async (task) => store.db.dlUpsertTask(task),
    dlUpdateTaskProgress: async (taskId, progressBytes, totalBytes) => {
      store.db.dlUpdateTaskProgress(taskId, progressBytes, totalBytes)
      if (progressBytes > 0) progressSaved = true
    },
    dlUpdateTaskStatus: async (taskId, patch) => store.db.dlUpdateTaskStatus(taskId, patch),
    dlDeleteTask: async (taskId) => store.db.dlDeleteTask(taskId),
    dlListTasks: async () => {
      const rows = store.db.dlListTasks()
      if (progressSaved && !commitListTasksIntercepted) {
        commitListTasksIntercepted = true
        commitListTasksEntered.resolve()
        // Yield inside runWorker's commit critical section between dlListTasks and dlGetTrack/dlUpsertTrack.
        await commitGate.promise
      }
      return rows
    },
    dlResetInterruptedTasks: async () => store.db.dlResetInterruptedTasks(),
    saveDownloadedLyric: async (id, lyric) => store.db.saveDownloadedLyric(id, lyric),
  }

  const manager = new DownloadManager({
    runInScope: store.runInScope,
    db: asyncDb,
    filePool,
    resolveAudioStream: async () => ({
      stream: bufferStream(Buffer.alloc(1024, 0x22)),
      ext: 'mp3',
      actualQuality: '128k',
      totalBytes: 1024,
    }),
    getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
    retryDelayMs: 20,
    emitThrottleMs: 20,
  })
  t.after(() => manager.dispose())

  await manager.enqueueTracks('default', { tracks: [track], quality: '128k', asSingle: true })
  await commitListTasksEntered.promise

  // Concurrent removal must wait for the commit critical section instead of interleaving between dlListTasks and dlUpsertTrack.
  const removePromise = manager.removeSingleTracks('default', [trackKey])
  await new Promise((r) => setTimeout(r, 20))
  commitGate.resolve()
  await removePromise

  await new Promise((r) => setTimeout(r, 40))
  const ov = await manager.getOverview('default')
  assert.equal(ov.singles.length, 0)
  assert.equal(ov.tasks.length, 0)
  assert.equal(await store.runInScope('default', () => store.db.dlGetTrack(trackKey)), null)
})

test('offline lyrics are saved and deleted under musicInfo.id (wy_101), not raw meta.musicId (101)', async (t) => {
  const track = makeTrack('wy', '101', 'Cross Platform Song')
  assert.equal(track.id, 'wy_101')
  assert.equal(track.meta.musicId, '101')

  const { store, manager } = await createFixture(t, {
    fetchLyric: async (tr) => ({ name: tr.name, singer: tr.singer, interval: '03:30', lyric: '[00:00.00]wy-101-lyric' }),
    resolveAudioStream: async () => ({
      stream: bufferStream(Buffer.from('wy-101-audio')),
      ext: 'mp3',
      actualQuality: '320k',
    }),
  })

  // Seed another platform's lyric under raw '101'
  await store.runInScope('default', () => {
    store.db.saveDownloadedLyric('101', { name: 'Other', singer: 'S', interval: '01:00', lyric: '[00:00.00]other-101' })
  })

  await manager.enqueueTracks('default', { tracks: [track], quality: '320k', asSingle: true })
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'wy_101 done')

  const state = store.getState('default')
  assert.equal(state.lyrics.get('wy_101')?.lyric, '[00:00.00]wy-101-lyric')
  assert.equal(state.lyrics.get('101')?.lyric, '[00:00.00]other-101')

  const rec = await store.runInScope('default', () => store.db.dlGetTrack(buildDownloadTrackKey(track)))
  assert.equal(rec?.musicId, 'wy_101')

  await manager.removeSingleTracks('default', [buildDownloadTrackKey(track)])
  assert.equal(state.lyrics.has('wy_101'), false)
  assert.equal(state.lyrics.get('101')?.lyric, '[00:00.00]other-101')
})

test('cancelTask and pauseTask racing with runWorker commit never clobber completed collection status', async (t) => {
  for (const action of ['cancel', 'pause'] as const) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), `al-dl-mgr-race-${action}-`))
    t.after(() => fs.rm(dir, { recursive: true, force: true }))
    const filePool = new GlobalDownloadFilePool(dir)
    await filePool.init()
    const store = createInMemoryMultiScopeDb()
    const track = makeTrack('tx', `race-${action}`)
    const trackKey = buildDownloadTrackKey(track)

    let progressSaved = false
    let commitIntercepted = false
    const commitEntered = createDeferred<void>()
    const commitGate = createDeferred<void>()

    const asyncDb: DownloadDbAdapter = {
      ...store.db,
      dlUpdateTaskProgress: async (taskId, progressBytes, totalBytes) => {
        store.db.dlUpdateTaskProgress(taskId, progressBytes, totalBytes)
        if (progressBytes > 0) progressSaved = true
      },
      dlListTasks: async () => {
        const rows = store.db.dlListTasks()
        if (progressSaved && !commitIntercepted) {
          commitIntercepted = true
          commitEntered.resolve()
          await commitGate.promise
        }
        return rows
      },
    }

    const manager = new DownloadManager({
      runInScope: store.runInScope,
      db: asyncDb,
      filePool,
      resolveAudioStream: async () => ({
        stream: bufferStream(Buffer.alloc(1024, 0x33)),
        ext: 'mp3',
        actualQuality: '128k',
        totalBytes: 1024,
      }),
      getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
      retryDelayMs: 20,
      emitThrottleMs: 20,
    })
    t.after(() => manager.dispose())

    await manager.enqueueCollection('default', {
      collection: { collectionId: `user:race_${action}`, kind: 'user', sourceListId: `race_${action}`, name: 'Race' },
      tracks: [track],
      quality: '128k',
    })
    await commitEntered.promise
    const taskId = store.db.dlListTasks()[0].taskId

    const actionPromise = action === 'cancel' ? manager.cancelTask('default', taskId) : manager.pauseTask('default', taskId)
    await new Promise((r) => setTimeout(r, 20))
    commitGate.resolve()
    await actionPromise
    await new Promise((r) => setTimeout(r, 40))

    const colTracks = await manager.getCollectionTracks('default', `user:race_${action}`)
    assert.equal(colTracks[0].trackKey, trackKey)
    assert.equal(colTracks[0].status, 'completed')
    assert.equal((await manager.getOverview('default')).tasks.length, 0)
  }
})

test('zero-network adoption from GlobalDownloadFilePool and SharedDownloadCache backfills cover and lyric', async (t) => {
  const track = makeTrack('wy', 'bf1', 'Backfill Song', 'https://example.com/bf1.jpg')
  const { dir, manager, store } = await createFixture(t, {
    fetchCover: async () => ({ bytes: Buffer.from('backfill-cover-jpeg'), ext: 'jpg' }),
    fetchLyric: async (tr) => ({ name: tr.name, singer: tr.singer, interval: '03:30', lyric: '[00:00.00]backfilled' }),
    findSharedCacheAudio: async (tr) => {
      if (tr.meta.musicId !== 'bf1') return null
      const p = path.join(dir, 'bf1-shared.flac')
      await fs.writeFile(p, Buffer.from('backfill-shared-flac'))
      return { filePath: p, quality: 'flac', ext: 'flac' }
    },
    resolveAudioStream: async () => {
      throw new Error('should not hit network for audio')
    },
  })

  // Device A adopts from SharedDownloadCache -> must backfill cover & downloaded lyric under track.id ('wy_bf1')
  await manager.enqueueTracks('devA', { tracks: [track], quality: 'flac', asSingle: true })
  const devATrack = (await manager.getOverview('devA')).singles[0]
  assert.equal(devATrack.actualQuality, 'flac')
  assert.ok(devATrack.coverFileKey)
  assert.equal(devATrack.hasLyric, true)
  assert.equal(store.getState('devA').lyrics.get('wy_bf1')?.lyric, '[00:00.00]backfilled')

  // Device B adopts Device A's audio from GlobalDownloadFilePool -> must also backfill cover & lyric for Device B
  await manager.enqueueTracks('devB', { tracks: [track], quality: 'flac', asSingle: true })
  const devBTrack = (await manager.getOverview('devB')).singles[0]
  assert.equal(devBTrack.actualQuality, 'flac')
  assert.ok(devBTrack.coverFileKey)
  assert.equal(devBTrack.hasLyric, true)
  assert.equal(store.getState('devB').lyrics.get('wy_bf1')?.lyric, '[00:00.00]backfilled')
})

test('enqueueCollection (merge:false) syncs totalCount to actual row count and handleWorkerFailure preserves playable status', async (t) => {
  const t1 = makeTrack('tx', 'cnt1')
  const t2 = makeTrack('tx', 'cnt2')
  const t3 = makeTrack('tx', 'cnt3')

  const { manager, store } = await createFixture(t, {
    resolveAudioStream: async (track, quality) => {
      if (track.meta.musicId === 'cnt1' && quality !== '128k') {
        throw new Error('upgrade failed')
      }
      const b = Buffer.from(`${track.meta.musicId}-${quality}`)
      return { stream: bufferStream(b), ext: 'mp3', actualQuality: quality, totalBytes: b.byteLength }
    },
  })

  // Seed collection with 3 tracks at 128k
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'online:tx:cnt', kind: 'online', sourceListId: 'cnt', name: 'Cnt' },
    tracks: [t1, t2, t3],
    quality: '128k',
  })
  await waitFor(async () => (await manager.getOverview('default')).tasks.length === 0, 4000, 'initial 3 done')

  // Re-enqueue only 1 track with merge: false -> totalCount must still equal actual row count (3), not 1
  await manager.enqueueCollection('default', {
    collection: { collectionId: 'online:tx:cnt', kind: 'online', sourceListId: 'cnt', name: 'Cnt' },
    tracks: [t1],
    quality: '128k',
    merge: false,
  })
  const col = await manager.getCollection('default', 'online:tx:cnt')
  assert.equal(col?.totalCount, 3)

  // Upgrade t1 to flac (fails after retries) -> existing playable 128k status must remain 'completed'
  await manager.upgradeCollectionQuality('default', 'online:tx:cnt', 'flac')
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.tasks.some((task) => task.trackKey === 'tx:cnt1' && task.status === 'failed')
  }, 4000, 't1 upgrade failed')

  const colTracks = await manager.getCollectionTracks('default', 'online:tx:cnt')
  assert.equal(colTracks.find((ct) => ct.trackKey === 'tx:cnt1')?.status, 'completed')
  assert.ok(await store.runInScope('default', () => store.db.dlGetTrack('tx:cnt1')))
})

test('defaults to 5 concurrent workers and retries failed tasks up to 3 times with exponential backoff', async (t) => {
  assert.equal(DEFAULT_MAX_CONCURRENT, 5)
  assert.equal(MAX_AUTO_RETRIES, 3)
  assert.equal(DEFAULT_RETRY_DELAY_MS, 2000)
  assert.equal(computeRetryDelayMs(2000, 1), 2000)
  assert.equal(computeRetryDelayMs(2000, 2), 4000)
  assert.equal(computeRetryDelayMs(2000, 3), 8000)

  // Part A: default maxConcurrent = 5 dispatches 5 workers concurrently out of 6 queued tracks
  let inFlight = 0
  let maxObserved = 0
  const releaseGates: Array<() => void> = []
  const tracks = Array.from({ length: 6 }, (_, i) => makeTrack('tx', `c5_${i}`))

  const fxConc = await createFixture(t, {
    resolveAudioStream: async (track, quality) => {
      inFlight++
      maxObserved = Math.max(maxObserved, inFlight)
      await new Promise<void>((resolve) => {
        releaseGates.push(resolve)
      })
      inFlight--
      const buf = Buffer.from(`conc-${track.meta.musicId}`)
      return { stream: bufferStream(buf), ext: 'mp3', actualQuality: quality, totalBytes: buf.byteLength }
    },
  })

  await fxConc.manager.enqueueTracks('default', { tracks, quality: '128k', asSingle: true })
  await waitFor(() => inFlight === 5, 4000, '5 workers active concurrently')
  assert.equal(maxObserved, 5)
  while (releaseGates.length > 0 || (await fxConc.manager.getOverview('default')).tasks.length > 0) {
    const fn = releaseGates.shift()
    if (fn) fn()
    else await new Promise((r) => setTimeout(r, 10))
  }
  assert.equal(maxObserved, 5)

  // Part B: exponential backoff retries up to 3 times (4 total attempts)
  const tRecover = makeTrack('wy', 'exp_ok')
  const tFail = makeTrack('wy', 'exp_fail')
  const okTimes: number[] = []
  const failTimes: number[] = []

  const fxRetry = await createFixture(t, {
    retryDelayMs: 30,
    resolveAudioStream: async (track, quality) => {
      const now = Date.now()
      if (track.meta.musicId === 'exp_ok') {
        okTimes.push(now)
        if (okTimes.length <= 3) throw new Error(`transient #${okTimes.length}`)
        const buf = Buffer.from('recovered-after-3-retries')
        return { stream: bufferStream(buf), ext: 'mp3', actualQuality: quality, totalBytes: buf.byteLength }
      }
      failTimes.push(now)
      throw new Error(`permanent #${failTimes.length}`)
    },
  })

  await fxRetry.manager.enqueueTracks('default', { tracks: [tRecover, tFail], quality: '128k', asSingle: true })
  await waitFor(async () => {
    const ov = await fxRetry.manager.getOverview('default')
    return (
      ov.singles.some((s) => s.trackKey === 'wy:exp_ok') &&
      ov.tasks.some((task) => task.trackKey === 'wy:exp_fail' && task.status === 'failed')
    )
  }, 5000, 'retry recovery + permanent failure')

  assert.equal(okTimes.length, 4)
  const gap1 = okTimes[1] - okTimes[0]
  const gap2 = okTimes[2] - okTimes[1]
  const gap3 = okTimes[3] - okTimes[2]
  // Expected: 30ms -> 60ms -> 120ms
  assert.ok(gap1 >= 20, `expected gap1 >= 20ms, got ${gap1}ms`)
  assert.ok(gap2 >= 45, `expected gap2 >= 45ms, got ${gap2}ms`)
  assert.ok(gap3 >= 95, `expected gap3 >= 95ms, got ${gap3}ms`)
  assert.ok(gap3 > gap1, `expected gap3 (${gap3}ms) > gap1 (${gap1}ms)`)

  assert.equal(failTimes.length, 4)
  const ovFinal = await fxRetry.manager.getOverview('default')
  const failedTask = ovFinal.tasks.find((task) => task.trackKey === 'wy:exp_fail')
  assert.equal(failedTask?.status, 'failed')
  assert.equal(failedTask?.retryCount, 3)
})

test('resolves missing track.meta.picUrl via resolveCoverUrl before fetching cover', async (t) => {
  const noPicTrack = makeTrack('kw', 'nopic_1', 'NoPic Track')
  let resolvedCount = 0
  let fetchedCoverUrl = ''

  const { manager, filePool } = await createFixture(t, {
    resolveAudioStream: async (_track, quality) => {
      const buf = Buffer.from('audio-nopic-1')
      return { stream: bufferStream(buf), ext: 'mp3', actualQuality: quality, totalBytes: buf.byteLength }
    },
    resolveCoverUrl: async (track) => {
      resolvedCount++
      return `https://cdn.example.com/resolved/${track.meta.musicId}.jpg`
    },
    fetchCover: async (url) => {
      fetchedCoverUrl = url
      return { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), ext: 'jpg' }
    },
  })

  await manager.enqueueTracks('default', { tracks: [noPicTrack], quality: '128k', asSingle: true })
  await waitFor(async () => {
    const ov = await manager.getOverview('default')
    return ov.singles.length === 1 && ov.tasks.length === 0
  }, 4000, 'nopic track completed')

  const ov = await manager.getOverview('default')
  assert.equal(resolvedCount, 1)
  assert.equal(fetchedCoverUrl, 'https://cdn.example.com/resolved/nopic_1.jpg')
  assert.equal(ov.singles[0].coverUrl, 'https://cdn.example.com/resolved/nopic_1.jpg')
  assert.ok(ov.singles[0].coverFileKey)
  assert.equal(await filePool.hasFile('covers', ov.singles[0].coverFileKey), true)
})

test('incremental DownloadEvent stream emits typed task_updated, task_progress (no overview broadcast), track_completed (no trackJson), collection_updated, and overview_reset', async (t) => {
  const track = makeTrack('wy', 'inc_event_1', 'Incremental Event Track')
  const emitted: Koda.DownloadV2.DownloadEvent[] = []
  let overviewCallsDuringStreaming = 0
  let inStreamingPhase = false

  const fx = await createFixture(t, {
    resolveAudioStream: async (_track, quality) => {
      const chunk1 = Buffer.alloc(4096, 1)
      const chunk2 = Buffer.alloc(4096, 2)
      const chunk3 = Buffer.alloc(4096, 3)
      const stream = Readable.from(
        (async function* () {
          inStreamingPhase = true
          yield chunk1
          await new Promise((r) => setTimeout(r, 15))
          yield chunk2
          await new Promise((r) => setTimeout(r, 15))
          yield chunk3
          inStreamingPhase = false
        })()
      )
      return {
        stream,
        ext: 'mp3',
        actualQuality: quality,
        totalBytes: chunk1.byteLength + chunk2.byteLength + chunk3.byteLength,
      }
    },
  })

  const origGetOverview = fx.store.db.dlGetOverview
  fx.store.db.dlGetOverview = () => {
    if (inStreamingPhase) overviewCallsDuringStreaming++
    return origGetOverview()
  }

  const unsub = fx.manager.onDownloadEvent((_scope, event) => {
    emitted.push(event)
  })
  t.after(unsub)

  await fx.manager.enqueueTracks('default', { tracks: [track], quality: '128k', asSingle: true })
  const eventsAfterEnqueueStart = emitted.length
  await waitFor(
    () => emitted.some((e) => e.type === 'track_completed' && e.record.trackKey === 'wy:inc_event_1'),
    4000,
    'track_completed incremental event'
  )

  // Progress ticks during streaming MUST NOT call dlGetOverview or broadcast overview_reset!
  assert.equal(overviewCallsDuringStreaming, 0, 'streaming progress ticks must never invoke dlGetOverview')
  const postEnqueueEvents = emitted.slice(eventsAfterEnqueueStart)
  assert.equal(
    postEnqueueEvents.some((e) => e.type === 'overview_reset'),
    false,
    'download lifecycle after enqueue must use incremental events, not overview_reset'
  )

  assert.ok(emitted.some((e) => e.type === 'task_updated'), 'should emit task_updated')
  assert.ok(emitted.some((e) => e.type === 'task_progress'), 'should emit task_progress')
  const completed = emitted.find((e) => e.type === 'track_completed')
  assert.ok(completed && completed.type === 'track_completed')
  // Typed track object directly on the wire — ZERO trackJson double-serialization!
  assert.equal(completed.record.track.name, 'Incremental Event Track')
  assert.equal('trackJson' in completed.record, false)
  assert.equal(JSON.stringify(emitted).includes('trackJson'), false)

  // Collection meta sync emits collection_updated
  await fx.manager.enqueueCollection('default', {
    collection: {
      collectionId: 'user:pl_inc',
      kind: 'user',
      sourceListId: 'pl_inc',
      name: 'Initial Title',
      coverUrl: null,
    },
    tracks: [track],
    quality: '128k',
  })
  emitted.length = 0
  await fx.manager.syncUserPlaylistMeta('default', 'user:pl_inc', { name: 'Renamed Title', coverUrl: null })
  const colEvent = emitted.find((e) => e.type === 'collection_updated')
  assert.ok(colEvent && colEvent.type === 'collection_updated')
  assert.equal(colEvent.collection.name, 'Renamed Title')

  // Bulk single removal emits overview_reset
  emitted.length = 0
  await fx.manager.removeSingleTracks('default', ['wy:inc_event_1'])
  const resetEvent = emitted.find((e) => e.type === 'overview_reset')
  assert.ok(resetEvent && resetEvent.type === 'overview_reset')
  assert.equal(resetEvent.overview.singles.length, 0)
})
