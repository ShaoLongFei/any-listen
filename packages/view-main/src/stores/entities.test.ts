import assert from 'node:assert/strict'
import test from 'node:test'

import { EntityStoreCore, derivePlaylistChildren, resolveCanonicalTrackId } from './entitiesCore.ts'

const makeTrack = (id: string, overrides: Partial<Koda.Music.MusicInfoOnline> = {}): Koda.Music.MusicInfoOnline => ({
  id,
  name: overrides.name ?? `Track ${id}`,
  singer: overrides.singer ?? `Artist ${id}`,
  interval: overrides.interval !== undefined ? overrides.interval : '03:20',
  meta: {
    source: 'wy',
    musicId: id,
    albumName: 'Album A',
    picUrl: null,
    createTime: 1,
    updateTime: 1,
    posTime: 1,
    ...overrides.meta,
  },
})

const makeUserList = (id: string, parentId: string | null = null, name = `List ${id}`): Koda.List.GeneralListInfo => ({
  id,
  parentId,
  name,
  type: 'general',
  meta: {
    songCount: 0,
    pic: '',
    playCount: 0,
    createTime: 1,
    updateTime: 1,
    posTime: 1,
    desc: '',
  },
})

test('resolveCanonicalTrackId builds canonical TrackId across platforms including kg audioId+hash', () => {
  assert.equal(resolveCanonicalTrackId(makeTrack('12345', { meta: { source: 'wy', musicId: '12345', albumName: '', createTime: 0, updateTime: 0, posTime: 0 } })), 'wy:12345')
  assert.equal(
    resolveCanonicalTrackId(
      makeTrack('kg_99_deadbeef', {
        meta: { source: 'kg', musicId: '99', hash: 'deadbeef', albumName: '', createTime: 0, updateTime: 0, posTime: 0 },
      })
    ),
    'kg:99:deadbeef'
  )
  assert.equal(
    resolveCanonicalTrackId(
      makeTrack('tx_mid001', {
        meta: { source: 'tx', songMid: 'mid001', musicId: 'mid001', albumName: '', createTime: 0, updateTime: 0, posTime: 0 },
      })
    ),
    'tx:mid001'
  )
})

test('single-write cover and metadata updates immediately synchronize across all playlists sharing a track', () => {
  const store = new EntityStoreCore()
  const trackA1 = makeTrack('101', { name: 'Old Title', meta: { source: 'wy', musicId: '101', albumName: 'Old Album', picUrl: null, createTime: 1, updateTime: 1, posTime: 1 } })
  const trackA2 = makeTrack('101', { name: 'Old Title', meta: { source: 'wy', musicId: '101', albumName: 'Old Album', picUrl: null, createTime: 1, updateTime: 1, posTime: 1 } })
  const trackB = makeTrack('202')

  store.setPlaylistTracks('list-1', [trackA1, trackB])
  store.setPlaylistTracks('list-2', [trackA2])

  // Both playlists point to the exact same canonical track entity in tracksById
  assert.equal(store.tracksById.size, 2)
  assert.strictEqual(store.getPlaylistTracks('list-1')[0], store.getPlaylistTracks('list-2')[0])

  const events: Array<{ trackId: string; playlists: readonly string[] }> = []
  store.onTrackUpdated((e) => events.push({ trackId: e.trackId, playlists: e.affectedPlaylistIds }))

  // Single cover write updates every playlist simultaneously
  const coverEvent = store.updateTrackCover(trackA1, 'https://img.example/cover.jpg')
  assert.ok(coverEvent)
  assert.deepEqual(coverEvent.affectedPlaylistIds.sort(), ['list-1', 'list-2'])
  assert.equal(store.getPlaylistTracks('list-1')[0].meta.picUrl, 'https://img.example/cover.jpg')
  assert.equal(store.getPlaylistTracks('list-2')[0].meta.picUrl, 'https://img.example/cover.jpg')

  // Single metadata patch (fixing stale sibling playlist bug) updates every playlist simultaneously
  const patchEvent = store.patchTrack(trackA1, { name: 'New Title', interval: '04:05' })
  assert.ok(patchEvent)
  assert.deepEqual(patchEvent.affectedPlaylistIds.sort(), ['list-1', 'list-2'])
  assert.equal(store.getPlaylistTracks('list-1')[0].name, 'New Title')
  assert.equal(store.getPlaylistTracks('list-2')[0].name, 'New Title')
  assert.equal(store.getPlaylistTracks('list-2')[0].interval, '04:05')
  assert.equal(events.length, 2)
})

test('derivePlaylistChildren computes tree without dual-index sync; moveUserLists does not mutate caller ids', () => {
  const store = new EntityStoreCore()
  const folder = makeUserList('folder-1', null, 'Folder 1')
  const listA = makeUserList('list-a', null, 'List A')
  const listB = makeUserList('list-b', null, 'List B')
  const child = makeUserList('child-1', 'folder-1', 'Child 1')
  store.setUserLists([folder, listA, listB, child])

  const treeBefore = derivePlaylistChildren(store.playlistsById, ['folder-1', 'list-a', 'list-b', 'child-1'])
  assert.deepEqual(treeBefore.get(null)?.map((l) => l.id), ['folder-1', 'list-a', 'list-b'])
  assert.deepEqual(treeBefore.get('folder-1')?.map((l) => l.id), ['child-1'])

  // Caller passes frozen / shared array — moveUserLists MUST NOT mutate it!
  const callerIds = Object.freeze(['list-a', 'list-b'])
  const changedParents = store.moveUserLists('folder-1', 0, callerIds)
  assert.deepEqual(callerIds, ['list-a', 'list-b'])
  assert.ok(changedParents.includes(null))
  assert.ok(changedParents.includes('folder-1'))
  assert.deepEqual(store.getSubUserLists(null).map((l) => l.id), ['folder-1'])
  assert.deepEqual(store.getSubUserLists('folder-1').map((l) => l.id), ['list-a', 'list-b', 'child-1'])

  // Recursive removal removes folder + all descendants and clears playlistTrackIds
  store.setPlaylistTracks('child-1', [makeTrack('555')])
  const removed = store.removeUserLists(['folder-1'])
  assert.deepEqual(removed.removedIds.sort(), ['child-1', 'folder-1', 'list-a', 'list-b'])
  assert.equal(store.hasPlaylistTracks('child-1'), false)
  assert.equal(store.getUserLists().length, 0)
})

test('reorderUserLists safely handles empty input and returns all affected parent IDs', () => {
  const store = new EntityStoreCore()
  assert.deepEqual(store.reorderUserLists(0, ['missing']), [])

  store.setUserLists([makeUserList('l1'), makeUserList('l2'), makeUserList('l3')])
  const parents = store.reorderUserLists(0, ['l2', 'l3'])
  assert.deepEqual(parents, [null])
  assert.deepEqual(store.getUserLists().map((l) => l.id), ['l2', 'l3', 'l1'])
})

test('canonical : vs legacy _ track IDs match across hasPlaylistTrack, removePlaylistTracks, and reorderPlaylistTracks', () => {
  const store = new EntityStoreCore()
  // Hydrated from SQLite with canonical colon IDs
  const wyHydrated = makeTrack('wy:12345', {
    meta: { source: 'wy', musicId: '12345', albumName: 'A', picUrl: null, createTime: 1, updateTime: 1, posTime: 1 },
  })
  const txHydrated = makeTrack('tx:004ceag51jj8Eb', {
    meta: {
      source: 'tx',
      musicId: '004ceag51jj8Eb',
      songMid: '004ceag51jj8Eb',
      albumName: 'B',
      picUrl: null,
      createTime: 1,
      updateTime: 1,
      posTime: 1,
    },
  })
  const kgHydrated = makeTrack('kg:46144692:HASH111', {
    meta: {
      source: 'kg',
      musicId: '46144692',
      hash: 'HASH111',
      albumName: 'C',
      picUrl: null,
      createTime: 1,
      updateTime: 1,
      posTime: 1,
    },
  })

  store.setPlaylistTracks('love', [wyHydrated, txHydrated, kgHydrated])

  // Online catalog emits underscore IDs — O(1) hasPlaylistTrack MUST match both string IDs and MusicInfo objects
  assert.equal(store.hasPlaylistTrack('love', 'wy_12345'), true)
  assert.equal(store.hasPlaylistTrack('love', 'tx_004ceag51jj8Eb'), true)
  assert.equal(store.hasPlaylistTrack('love', 'kg_46144692_HASH111'), true)
  assert.equal(store.hasPlaylistTrack('love', 'wy_99999'), false)

  const txOnlineObj = makeTrack('tx_004ceag51jj8Eb', {
    meta: {
      source: 'tx',
      musicId: '004ceag51jj8Eb',
      songMid: '004ceag51jj8Eb',
      albumName: 'B',
      picUrl: null,
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  })
  assert.equal(store.hasPlaylistTrack('love', txOnlineObj), true)

  // Synchronous reorderPlaylistTracks matches SQLite semantics and accepts underscore IDs
  assert.equal(store.reorderPlaylistTracks('love', 0, ['kg_46144692_HASH111']), true)
  assert.deepEqual(
    store.getPlaylistTracks('love').map((t) => t.id),
    ['kg:46144692:HASH111', 'wy:12345', 'tx:004ceag51jj8Eb']
  )

  // Unfavoriting from online view passes underscore ID and removes canonical colon entry cleanly
  assert.equal(store.removePlaylistTracks('love', ['tx_004ceag51jj8Eb']), true)
  assert.equal(store.hasPlaylistTrack('love', 'tx_004ceag51jj8Eb'), false)
  assert.equal(store.hasPlaylistTrack('love', 'tx:004ceag51jj8Eb'), false)
  assert.deepEqual(
    store.getPlaylistTracks('love').map((t) => t.id),
    ['kg:46144692:HASH111', 'wy:12345']
  )
})

test('cover-only patchTrack marks textFieldsChanged=false so large playlists avoid unnecessary resets', () => {
  const store = new EntityStoreCore()
  const t1 = makeTrack('wy:500', {
    name: 'Same Name',
    singer: 'Same Singer',
    interval: '03:00',
    meta: { source: 'wy', musicId: '500', albumName: 'Same Album', picUrl: null, createTime: 1, updateTime: 1, posTime: 1 },
  })
  store.setPlaylistTracks('p1', [t1])

  const picOnlyEvent = store.patchTrack(t1, {
    name: 'Same Name',
    singer: 'Same Singer',
    interval: '03:00',
    meta: { ...t1.meta, picUrl: 'https://cdn.example/new-cover.jpg' },
  })
  assert.ok(picOnlyEvent)
  assert.equal(picOnlyEvent.textFieldsChanged, false)
  assert.equal(store.getPlaylistTracks('p1')[0].meta.picUrl, 'https://cdn.example/new-cover.jpg')

  const renameEvent = store.patchTrack(t1, { name: 'Updated Name' })
  assert.ok(renameEvent)
  assert.equal(renameEvent.textFieldsChanged, true)
})
