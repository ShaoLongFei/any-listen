import { AsyncLocalStorage } from 'node:async_hooks'
import assert from 'node:assert/strict'
import EventEmitter from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'

import { LIST_IDS } from '@any-listen/common/constants'

import { setAccountScopeProvider } from '../../common/accountScope'
import { GlobalDownloadFilePool } from './filePool'
import { DownloadManager } from './manager'
import { buildDownloadTrackKey } from './quality'
import { attachPlaylistDownloadSync, type PlaylistSyncManager } from './syncHook'
import type { DownloadDbAdapter } from './types'

const makeTrack = (
  source: string,
  musicId: string,
  opts: { id?: string; name?: string } = {}
): AnyListen.Music.MusicInfo =>
  ({
    id: opts.id ?? `${source}_${musicId}`,
    name: opts.name ?? `Track ${musicId}`,
    singer: `Singer ${musicId}`,
    interval: '03:20',
    meta: {
      source,
      musicId,
      albumName: `Album ${musicId}`,
      picUrl: null,
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  }) as AnyListen.Music.MusicInfo

const makeGeneralList = (id: string, name = `List ${id}`): AnyListen.List.GeneralListInfo =>
  ({
    id,
    name,
    type: 'general',
    parentId: null,
    meta: { songCount: 0, createTime: 0, updateTime: 0, posTime: 0 },
  }) as AnyListen.List.GeneralListInfo

const makeOnlineList = (id: string, name = `Online ${id}`): AnyListen.List.OnlineListInfo =>
  ({
    id,
    name,
    type: 'online',
    parentId: null,
    meta: {
      songCount: 0,
      createTime: 0,
      updateTime: 0,
      posTime: 0,
      source: 'kw',
      sourceType: 'songlist',
      extensionId: 'ext-1',
      syncId: 'sync-1',
      autoSync: true,
    },
  }) as AnyListen.List.OnlineListInfo

const makeCollection = (
  sourceListId: string,
  overrides: Partial<AnyListen.DownloadV2.DownloadCollectionRecord> = {}
): AnyListen.DownloadV2.DownloadCollectionRecord => ({
  collectionId: `user:${sourceListId}`,
  kind: 'user',
  sourceListId,
  sourcePlatform: null,
  name: `Col ${sourceListId}`,
  author: null,
  description: null,
  coverFileKey: null,
  coverUrl: null,
  preferredQuality: '320k',
  autoSync: true,
  totalCount: 0,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
})

const makeCollectionTrack = (
  collectionId: string,
  track: AnyListen.Music.MusicInfo,
  position = 0,
  status: AnyListen.DownloadV2.DownloadCollectionTrackStatus = 'completed'
): AnyListen.DownloadV2.DownloadCollectionTrackRecord => ({
  collectionId,
  trackKey: buildDownloadTrackKey(track),
  position,
  trackJson: JSON.stringify(track),
  status,
  addedAt: 1,
  track: {
    trackKey: buildDownloadTrackKey(track),
    musicId: track.meta.musicId || track.id,
    source: track.meta.source,
    name: track.name,
    singer: track.singer,
    trackJson: JSON.stringify(track),
    isSingle: false,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: 'a'.repeat(32) + '.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 100,
    hasLyric: false,
    downloadedAt: 1,
    updatedAt: 1,
  },
})

const flushAsync = async (ticks = 12) => {
  for (let i = 0; i < ticks; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

interface RecordedCall {
  method: string
  scope: string
  args: unknown[]
}

const createMockManager = (options: {
  collectionsByScope?: Record<string, Record<string, AnyListen.DownloadV2.DownloadCollectionRecord>>
  tracksByScope?: Record<string, Record<string, AnyListen.DownloadV2.DownloadCollectionTrackRecord[]>>
  delayMs?: number
} = {}) => {
  const calls: RecordedCall[] = []
  const maybeDelay = async () => {
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs))
  }
  const getCol = (scope: string, listId: string) =>
    options.collectionsByScope?.[scope]?.[listId] ?? options.collectionsByScope?.['__default__']?.[listId] ?? null
  const getColById = (scope: string, collectionId: string) => {
    const scoped = options.collectionsByScope?.[scope] ?? options.collectionsByScope?.['__default__'] ?? {}
    for (const col of Object.values(scoped)) {
      if (col.collectionId === collectionId) return col
    }
    return null
  }
  const getTracks = (scope: string, collectionId: string) =>
    options.tracksByScope?.[scope]?.[collectionId] ?? options.tracksByScope?.['__default__']?.[collectionId] ?? []

  const manager: PlaylistSyncManager = {
    async getOverview(scope) {
      calls.push({ method: 'getOverview', scope, args: [] })
      await maybeDelay()
      const scoped = options.collectionsByScope?.[scope] ?? options.collectionsByScope?.['__default__'] ?? {}
      return {
        singles: [],
        collections: Object.values(scoped),
        tasks: [],
        totalBytes: 0,
      }
    },
    async getCollection(scope, collectionId) {
      calls.push({ method: 'getCollection', scope, args: [collectionId] })
      await maybeDelay()
      return getColById(scope, collectionId)
    },
    async findAutoSyncCollectionByUserListId(scope, userListId) {
      calls.push({ method: 'findAutoSyncCollectionByUserListId', scope, args: [userListId] })
      await maybeDelay()
      const col = getCol(scope, userListId)
      return col && col.kind === 'user' && col.autoSync ? col : null
    },
    async getCollectionTracks(scope, collectionId) {
      calls.push({ method: 'getCollectionTracks', scope, args: [collectionId] })
      await maybeDelay()
      return getTracks(scope, collectionId)
    },
    async enqueueCollection(scope, req) {
      calls.push({ method: 'enqueueCollection', scope, args: [req] })
      await maybeDelay()
    },
    async detachTrackFromCollection(scope, collectionId, trackKey) {
      calls.push({ method: 'detachTrackFromCollection', scope, args: [collectionId, trackKey] })
      await maybeDelay()
    },
    async removeCollection(scope, collectionId) {
      calls.push({ method: 'removeCollection', scope, args: [collectionId] })
      await maybeDelay()
    },
    async syncUserPlaylistMeta(scope, collectionId, patch) {
      calls.push({ method: 'syncUserPlaylistMeta', scope, args: [collectionId, patch] })
      await maybeDelay()
    },
  }

  return { manager, calls }
}

const createListEvents = () => new EventEmitter()

test('auto-syncs love playlist on add and remove (matching musicInfo.id without cross-source collision)', async (t) => {
  const trackKw = makeTrack('kw', '1', { id: 'kw_1', name: 'KW Song 1' })
  const trackTx = makeTrack('tx', '1', { id: 'tx_1', name: 'TX Song 1' })
  const trackX = makeTrack('kw', '42', { id: 'kw_42', name: 'Track X' })

  const { manager, calls } = createMockManager({
    collectionsByScope: {
      __default__: {
        [LIST_IDS.LOVE]: makeCollection(LIST_IDS.LOVE, {
          name: 'love',
          preferredQuality: '320k',
          autoSync: true,
        }),
      },
    },
    tracksByScope: {
      __default__: {
        'user:love': [
          makeCollectionTrack('user:love', trackKw, 0),
          makeCollectionTrack('user:love', trackTx, 1),
        ],
      },
    },
  })
  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: () => undefined, // dbService.getUserListById('love') returns undefined in real app
  })
  t.after(detach)

  listEvents.emit('list_music_add', LIST_IDS.LOVE, [trackX], 'bottom', false)
  listEvents.emit('list_music_remove', LIST_IDS.LOVE, ['kw_1'], false, false)
  await flushAsync()

  const enqueueCalls = calls.filter((c) => c.method === 'enqueueCollection')
  assert.equal(enqueueCalls.length, 1)
  const req = enqueueCalls[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest
  assert.equal(req.collection.collectionId, 'user:love')
  assert.equal(req.collection.kind, 'user')
  assert.equal(req.collection.sourceListId, LIST_IDS.LOVE)
  assert.equal(req.quality, '320k')
  assert.equal(req.autoSync, true)
  assert.equal(req.merge, true)
  assert.deepEqual(
    req.tracks.map((tr) => tr.id),
    ['kw_42']
  )

  const detachCalls = calls.filter((c) => c.method === 'detachTrackFromCollection')
  assert.equal(detachCalls.length, 1)
  assert.deepEqual(detachCalls[0].args, ['user:love', 'kw:1'])
})

test('auto-syncs general user playlists on add/rename/overwrite/move/clear/delete and skips redundant updates', async (t) => {
  const t1 = makeTrack('kw', '1')
  const t2 = makeTrack('kw', '2')
  const t3 = makeTrack('kw', '3')

  const lists = new Map<string, AnyListen.List.MyListInfo>([
    ['custom_1', makeGeneralList('custom_1', 'Old Name')],
    ['custom_2', makeGeneralList('custom_2', 'Second List')],
  ])

  const { manager, calls } = createMockManager({
    collectionsByScope: {
      __default__: {
        custom_1: makeCollection('custom_1', {
          name: 'Old Name',
          preferredQuality: 'flac',
          autoSync: true,
        }),
        custom_2: makeCollection('custom_2', {
          name: 'Second List',
          preferredQuality: '320k',
          autoSync: true,
        }),
      },
    },
    tracksByScope: {
      __default__: {
        'user:custom_1': [makeCollectionTrack('user:custom_1', t1, 0), makeCollectionTrack('user:custom_1', t2, 1)],
      },
    },
  })

  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: (id) => lists.get(id),
  })
  t.after(detach)

  // Rename
  listEvents.emit('list_update', [{ ...makeGeneralList('custom_1', 'Renamed List') }], false, false)
  // Same name (e.g. updateSongCount sync:true) should not trigger meta update
  listEvents.emit('list_update', [{ ...makeGeneralList('custom_1', 'Old Name') }], true, false)
  // Malformed list_move payload emitted as 'list_update' by musicList/event.ts
  listEvents.emit('list_update', 'folder_1', 0, ['custom_1'], false)
  // Overwrite: keeps t2, removes t1, adds t3
  listEvents.emit('list_music_overwrite', 'custom_1', [t2, t3], false)
  // Move t1 from custom_1 to custom_2
  listEvents.emit('list_music_move', 'custom_1', 'custom_2', [t1], 'bottom', false)
  // Clear custom_1
  listEvents.emit('list_music_clear', ['custom_1'], false)
  await flushAsync()
  // Delete custom_1 (musicListEvent deletes from DB before emitting list_remove)
  lists.delete('custom_1')
  listEvents.emit('list_remove', ['custom_1'], false)
  // Reorder should be a no-op
  listEvents.emit('list_music_update_position', 'custom_2', 0, [t1.id], false)
  await flushAsync()

  const metaCalls = calls.filter((c) => c.method === 'syncUserPlaylistMeta')
  assert.equal(metaCalls.length, 1)
  assert.deepEqual(metaCalls[0].args, ['user:custom_1', { name: 'Renamed List' }])

  const overwriteEnqueues = calls.filter(
    (c) => c.method === 'enqueueCollection' && (c.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).collection.collectionId === 'user:custom_1'
  )
  assert.equal(overwriteEnqueues.length, 1)
  assert.deepEqual(
    (overwriteEnqueues[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).tracks.map((tr) => tr.id),
    [t3.id]
  )
  assert.equal((overwriteEnqueues[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).quality, 'flac')
  assert.equal((overwriteEnqueues[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).merge, true)

  const moveEnqueues = calls.filter(
    (c) => c.method === 'enqueueCollection' && (c.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).collection.collectionId === 'user:custom_2'
  )
  assert.equal(moveEnqueues.length, 1)
  assert.deepEqual(
    (moveEnqueues[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).tracks.map((tr) => tr.id),
    [t1.id]
  )
  assert.equal((moveEnqueues[0].args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).quality, '320k')

  const detachKeysForCustom1 = calls
    .filter((c) => c.method === 'detachTrackFromCollection' && c.args[0] === 'user:custom_1')
    .map((c) => c.args[1])
  assert.ok(detachKeysForCustom1.includes('kw:1'))
  assert.ok(detachKeysForCustom1.includes('kw:2'))

  const removeCalls = calls.filter((c) => c.method === 'removeCollection')
  assert.equal(removeCalls.length, 1)
  assert.deepEqual(removeCalls[0].args, ['user:custom_1'])
})

test('Review Focus #5: strictly ignores online playlists, default, last_played, unknown, and non-autoSync lists', async (t) => {
  const trackY = makeTrack('kw', '99')
  const onlineList = makeOnlineList('online_saved_1', 'Online Playlist')
  const manualGeneral = makeGeneralList('manual_1', 'Manual List')

  const lists = new Map<string, AnyListen.List.MyListInfo>([
    ['online_saved_1', onlineList],
    ['manual_1', manualGeneral],
  ])

  const { manager, calls } = createMockManager({
    collectionsByScope: {
      __default__: {
        // Real downloaded online playlists are keyed under online:<source>:<id>, kind='online', autoSync=false
        'online:wy:online_saved_1': makeCollection('online_saved_1', {
          collectionId: 'online:wy:online_saved_1',
          kind: 'online',
          sourcePlatform: 'wy',
          autoSync: false,
        }),
        [LIST_IDS.DEFAULT]: makeCollection(LIST_IDS.DEFAULT, { autoSync: true }),
        [LIST_IDS.LAST_PLAYED]: makeCollection(LIST_IDS.LAST_PLAYED, { autoSync: true }),
        // manual_1 is intentionally NOT autoSync
        manual_1: makeCollection('manual_1', { autoSync: false }),
      },
    },
  })

  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: (id) => lists.get(id),
  })
  t.after(detach)

  // Online list events (including onlineListProvider overwrite!)
  listEvents.emit('list_music_overwrite', 'online_saved_1', [trackY], false)
  listEvents.emit('list_music_add', 'online_saved_1', [trackY], 'bottom', false)
  listEvents.emit('list_music_remove', 'online_saved_1', [trackY.id], false, false)
  listEvents.emit('list_music_clear', ['online_saved_1'], false)
  listEvents.emit('list_update', [{ ...onlineList, name: 'Online Renamed' }], false, false)
  // Real musicListEvent deletes from DB before emitting list_remove, so getUserListById returns undefined
  lists.delete('online_saved_1')
  listEvents.emit('list_remove', ['online_saved_1'], false)
  // Also ensure deleting an un-downloaded user list never calls removeCollection
  listEvents.emit('list_remove', ['not_downloaded_general'], false)
  // And deleting a non-autoSync user list never calls removeCollection
  lists.delete('manual_1')
  listEvents.emit('list_remove', ['manual_1'], false)

  // System lists
  listEvents.emit('list_music_add', LIST_IDS.DEFAULT, [trackY], 'bottom', false)
  listEvents.emit('list_music_remove', LIST_IDS.DEFAULT, [trackY.id], false, false)
  listEvents.emit('list_music_overwrite', LIST_IDS.DEFAULT, [trackY], false)
  listEvents.emit('list_music_clear', [LIST_IDS.DEFAULT], false)
  listEvents.emit('list_remove', [LIST_IDS.DEFAULT], false)

  listEvents.emit('list_music_add', LIST_IDS.LAST_PLAYED, [trackY], 'bottom', false)
  listEvents.emit('list_music_remove', LIST_IDS.LAST_PLAYED, [trackY.id], false, false)
  listEvents.emit('list_music_overwrite', LIST_IDS.LAST_PLAYED, [trackY], false)
  listEvents.emit('list_music_clear', [LIST_IDS.LAST_PLAYED], false)
  listEvents.emit('list_remove', [LIST_IDS.LAST_PLAYED], false)

  // Unknown list
  listEvents.emit('list_music_add', 'unknown_list', [trackY], 'bottom', false)
  listEvents.emit('list_music_overwrite', 'unknown_list', [trackY], false)

  // Non-autoSync user playlist
  listEvents.emit('list_music_add', 'manual_1', [trackY], 'bottom', false)
  listEvents.emit('list_music_remove', 'manual_1', [trackY.id], false, false)
  listEvents.emit('list_music_overwrite', 'manual_1', [trackY], false)
  listEvents.emit('list_update', [{ ...manualGeneral, name: 'Manual Renamed' }], false, false)
  listEvents.emit('list_music_clear', ['manual_1'], false)

  await flushAsync()

  const mutatingCalls = calls.filter(
    (c) => c.method !== 'findAutoSyncCollectionByUserListId' && c.method !== 'getCollection'
  )
  assert.deepEqual(mutatingCalls, [])
  // Online, default, last_played, and unknown must never even query findAutoSyncCollectionByUserListId
  assert.deepEqual(
    calls.filter((c) => c.method === 'findAutoSyncCollectionByUserListId' && c.args[0] !== 'manual_1'),
    []
  )
  // Online collection keyed under online:wy:online_saved_1 must remain untouched
  assert.ok(await manager.getCollection('__default__', 'online:wy:online_saved_1'))
  // Default / last_played must not even query getCollection
  assert.deepEqual(
    calls.filter(
      (c) => c.method === 'getCollection' && (c.args[0] === 'user:default' || c.args[0] === 'user:last_played')
    ),
    []
  )
})

test('captures originating accountScope synchronously at event-firing time across Web devices', async (t) => {
  const als = new AsyncLocalStorage<string>()
  setAccountScopeProvider({
    getScope: () => als.getStore(),
    runInScope: (scope, fn) => als.run(scope, fn),
  })
  t.after(() => setAccountScopeProvider(null))

  const trackA = makeTrack('kw', '101', { name: 'Alpha Track' })
  const trackB = makeTrack('kw', '202', { name: 'Beta Track' })

  const { manager, calls } = createMockManager({
    delayMs: 15,
    collectionsByScope: {
      device_alpha: {
        [LIST_IDS.LOVE]: makeCollection(LIST_IDS.LOVE, { preferredQuality: 'flac', autoSync: true }),
      },
      device_beta: {
        [LIST_IDS.LOVE]: makeCollection(LIST_IDS.LOVE, { preferredQuality: '128k', autoSync: true }),
      },
    },
  })

  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: () => undefined,
  })
  t.after(detach)

  als.run('device_alpha', () => {
    listEvents.emit('list_music_add', LIST_IDS.LOVE, [trackA], 'bottom', false)
  })
  als.run('device_beta', () => {
    listEvents.emit('list_music_add', LIST_IDS.LOVE, [trackB], 'bottom', false)
  })

  await new Promise((r) => setTimeout(r, 120))

  const enqueues = calls.filter((c) => c.method === 'enqueueCollection')
  assert.equal(enqueues.length, 2)
  const alpha = enqueues.find((c) => c.scope === 'device_alpha')
  const beta = enqueues.find((c) => c.scope === 'device_beta')
  assert.ok(alpha, 'expected device_alpha enqueue')
  assert.ok(beta, 'expected device_beta enqueue')
  assert.equal((alpha.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).quality, 'flac')
  assert.deepEqual(
    (alpha.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).tracks.map((tr) => tr.id),
    ['kw_101']
  )
  assert.equal((beta.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).quality, '128k')
  assert.deepEqual(
    (beta.args[0] as AnyListen.DownloadV2.EnqueueCollectionRequest).tracks.map((tr) => tr.id),
    ['kw_202']
  )
})

test('unsubscribe stops all subsequent playlist sync events', async (t) => {
  const { manager, calls } = createMockManager({
    collectionsByScope: {
      __default__: {
        [LIST_IDS.LOVE]: makeCollection(LIST_IDS.LOVE, { autoSync: true }),
      },
    },
  })
  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: () => undefined,
  })
  detach()

  listEvents.emit('list_music_add', LIST_IDS.LOVE, [makeTrack('kw', '77')], 'bottom', false)
  listEvents.emit('list_remove', ['custom_1'], false)
  await flushAsync()

  assert.equal(calls.length, 0)
})

test('deleting a folder cascades removal to auto-synced child playlists missing from getAllUserLists', async (t) => {
  const child = makeGeneralList('child_1', 'Child Playlist')
  const survivor = makeGeneralList('keep_1', 'Survivor Playlist')
  const remainingUserLists = new Map<string, AnyListen.List.MyListInfo>([
    ['child_1', child],
    ['keep_1', survivor],
  ])

  const { manager, calls } = createMockManager({
    collectionsByScope: {
      __default__: {
        child_1: makeCollection('child_1', { autoSync: true }),
        keep_1: makeCollection('keep_1', { autoSync: true }),
        'online:wy:saved_1': makeCollection('saved_1', {
          collectionId: 'online:wy:saved_1',
          kind: 'online',
          sourcePlatform: 'wy',
          autoSync: false,
        }),
      },
    },
  })

  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: (id) => remainingUserLists.get(id),
    getAllUserLists: () => ({
      defaultList: { id: LIST_IDS.DEFAULT, name: 'default' } as AnyListen.List.MyDefaultListInfo,
      loveList: { id: LIST_IDS.LOVE, name: 'love' } as AnyListen.List.MyLoveListInfo,
      lastPlayList: { id: LIST_IDS.LAST_PLAYED, name: 'last' } as AnyListen.List.MyLastPlayListInfo,
      userList: [...remainingUserLists.values()] as AnyListen.List.UserListInfo[],
    }),
  })
  t.after(detach)

  // Folder deletion cascades child_1 out of DB before emitting list_remove(['folder_1'])
  remainingUserLists.delete('child_1')
  listEvents.emit('list_remove', ['folder_1'], false)
  await flushAsync()

  const removeCalls = calls.filter((c) => c.method === 'removeCollection')
  assert.deepEqual(
    removeCalls.map((c) => c.args[0]),
    ['user:child_1']
  )
})

const createAsyncInMemoryDb = () => {
  const tracks = new Map<string, AnyListen.DownloadV2.DownloadedTrackRecord>()
  const collections = new Map<string, AnyListen.DownloadV2.DownloadCollectionRecord>()
  const collectionTracks = new Map<string, Map<string, AnyListen.DownloadV2.DownloadCollectionTrackRecord>>()
  const tasks = new Map<string, AnyListen.DownloadV2.DownloadTaskRecord>()

  const buildCollectionSummary = (c: AnyListen.DownloadV2.DownloadCollectionRecord) => {
    const entries = [...(collectionTracks.get(c.collectionId)?.values() ?? [])]
    return {
      ...c,
      completedCount: entries.filter((e) => e.status === 'completed').length,
      failedCount: entries.filter((e) => e.status === 'failed').length,
      totalBytes: 0,
    }
  }

  const db: DownloadDbAdapter = {
    async dlGetOverview() {
      return {
        singles: [...tracks.values()].filter((t) => t.isSingle),
        collections: [...collections.values()].map(buildCollectionSummary),
        tasks: [...tasks.values()],
        totalBytes: [...tracks.values()].reduce((s, t) => s + t.audioSizeBytes, 0),
      }
    },
    async dlTotalTrackCount() {
      return tracks.size
    },
    async dlGetTrack(trackKey) {
      return tracks.get(trackKey) ?? null
    },
    async dlUpsertTrack(record) {
      tracks.set(record.trackKey, { ...record })
      return { audioFileKey: null, coverFileKey: null }
    },
    async dlMarkSingle(trackKey, now = Date.now()) {
      const t = tracks.get(trackKey)
      if (!t) return null
      t.isSingle = true
      t.singleAddedAt = t.singleAddedAt ?? now
      return { ...t }
    },
    async dlRemoveSingleAndCollectOrphans() {
      return []
    },
    async dlUpsertCollection(col, colTracks) {
      collections.set(col.collectionId, { ...col })
      let map = collectionTracks.get(col.collectionId)
      if (!map) collectionTracks.set(col.collectionId, (map = new Map()))
      for (const ct of colTracks) map.set(ct.trackKey, { ...ct })
    },
    async dlGetCollection(collectionId) {
      const c = collections.get(collectionId)
      return c ? buildCollectionSummary(c) : null
    },
    async dlUpdateCollectionMeta(collectionId, patch) {
      const c = collections.get(collectionId)
      if (!c) return null
      if (patch.name !== undefined) c.name = patch.name
      if (patch.preferredQuality !== undefined) c.preferredQuality = patch.preferredQuality
      if (patch.autoSync !== undefined) c.autoSync = patch.autoSync
      if (patch.totalCount !== undefined) c.totalCount = patch.totalCount
      return buildCollectionSummary(c)
    },
    async dlGetCollectionTracks(collectionId) {
      const map = collectionTracks.get(collectionId)
      if (!map) return []
      return [...map.values()]
        .sort((a, b) => a.position - b.position)
        .map((ct) => ({ ...ct, track: tracks.get(ct.trackKey) ?? null }))
    },
    async dlUpdateCollectionTrackStatus(collectionId, trackKey, status) {
      const entry = collectionTracks.get(collectionId)?.get(trackKey)
      if (entry) entry.status = status
    },
    async dlFindAutoSyncCollectionByUserListId(userListId) {
      for (const c of collections.values()) {
        if (c.kind === 'user' && c.sourceListId === userListId && c.autoSync) {
          return buildCollectionSummary(c)
        }
      }
      return null
    },
    async dlRemoveCollectionAndCollectOrphans(collectionId) {
      collections.delete(collectionId)
      collectionTracks.delete(collectionId)
      return []
    },
    async dlDetachTrackFromCollectionAndCollectOrphans(collectionId, trackKey) {
      collectionTracks.get(collectionId)?.delete(trackKey)
      const c = collections.get(collectionId)
      if (c) c.totalCount = collectionTracks.get(collectionId)?.size ?? 0
      return []
    },
    async dlUpsertTask(task) {
      tasks.set(task.trackKey, { ...task })
      return { ...task }
    },
    async dlUpdateTaskProgress(taskId, progressBytes, totalBytes) {
      for (const t of tasks.values()) {
        if (t.taskId === taskId) {
          t.progressBytes = progressBytes
          t.totalBytes = totalBytes
        }
      }
    },
    async dlUpdateTaskStatus(taskId, patch) {
      for (const t of tasks.values()) {
        if (t.taskId === taskId) {
          t.status = patch.status
          if (patch.errorMessage !== undefined) t.errorMessage = patch.errorMessage
          if (patch.retryCount !== undefined) t.retryCount = patch.retryCount
        }
      }
    },
    async dlDeleteTask(taskId) {
      for (const [k, t] of tasks.entries()) {
        if (t.taskId === taskId) tasks.delete(k)
      }
    },
    async dlListTasks() {
      return [...tasks.values()]
    },
    async dlResetInterruptedTasks() {
      return 0
    },
    async saveDownloadedLyric() {},
  }
  return db
}

test('integration: incremental list_music_add with async DB adapter preserves existing tracks and appends at next position', async (t: TestContext) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dl-sync-hook-'))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  const filePool = new GlobalDownloadFilePool(tmpDir)
  const db = createAsyncInMemoryDb()
  const manager = new DownloadManager({
    runInScope: async (_scope, fn) => fn(),
    db,
    filePool,
    resolveAudioStream: async (_track, quality) => ({
      stream: Readable.from([Buffer.alloc(2048, 0x11)]),
      ext: 'mp3',
      actualQuality: quality,
      totalBytes: 2048,
    }),
    getFreeDiskBytes: async () => 10 * 1024 * 1024 * 1024,
  })
  await manager.init()
  t.after(() => manager.dispose())

  const track1 = makeTrack('kw', '10')
  const track2 = makeTrack('kw', '20')
  await manager.enqueueCollection('__default__', {
    collection: { collectionId: 'user:love', kind: 'user', sourceListId: LIST_IDS.LOVE, name: 'love' },
    tracks: [track1],
    quality: '320k',
    autoSync: true,
  })
  await flushAsync(25)

  const listEvents = createListEvents()
  const detach = attachPlaylistDownloadSync(manager, listEvents, {
    getUserListById: () => undefined,
  })
  t.after(detach)

  listEvents.emit('list_music_add', LIST_IDS.LOVE, [track2], 'bottom', false)
  // Wait for async download completion
  for (let i = 0; i < 100; i++) {
    const colTracks = await manager.getCollectionTracks('__default__', 'user:love')
    if (colTracks.length === 2 && colTracks.every((ct) => ct.status === 'completed')) break
    await new Promise((r) => setTimeout(r, 15))
  }

  const col = await manager.getCollection('__default__', 'user:love')
  assert.equal(col?.totalCount, 2)
  const colTracks = await manager.getCollectionTracks('__default__', 'user:love')
  assert.deepEqual(
    colTracks.map((ct) => ({ key: ct.trackKey, pos: ct.position, status: ct.status })),
    [
      { key: 'kw:10', pos: 0, status: 'completed' },
      { key: 'kw:20', pos: 1, status: 'completed' },
    ]
  )
})
