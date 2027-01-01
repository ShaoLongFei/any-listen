import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { UnifiedTrackCacheStore } from '../../cache/trackCacheStore'
import { GlobalDownloadFilePool } from '../../download/filePool'
import { buildAudioFileKey } from '../../download/quality'
import { SharedDownloadCache } from '../../proxyServer/cache'
import { createDbSourceScoreStore } from '../../resources/sourceScoreStore'
import { createDbRoamGraphCache } from '../../roam/graphCache'
import { AccountKvStore } from '../../storage/accountKvStore'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../../../../..')
const scriptsRequire = createRequire(path.join(repoRoot, 'packages/shared/scripts/package.json'))
const { build } = scriptsRequire('esbuild') as {
  build: (opts: Record<string, unknown>) => Promise<{ outputFiles: Array<{ text: string }> }>
}
const dbServiceDir = __dirname
const nativeBindingAbs = path.join(
  repoRoot,
  'node_modules/.pnpm/better-sqlite3@13.2.0/node_modules/better-sqlite3/build/Release/better_sqlite3.node'
)
const nativeBindingRel = path.relative(dbServiceDir, nativeBindingAbs)
const require = createRequire(path.join(dbServiceDir, 'db.ts'))

const {
  outputFiles: [bundle],
} = await build({
  stdin: {
    resolveDir: dbServiceDir,
    contents: `
      export * from './db'
      export * from './tables'
      export * from './sparseOrder'
      export * from './backupTask'
      export * from './modules/tracks'
      export * from './modules/music_library'
      export * from './modules/play_list'
      export * from './modules/lyric'
      export * from './modules/music_url'
      export * from './modules/dislike_list'
      export * from './modules/play_count'
      export * from './modules/metadata'
      export * from './modules/download_v2'
      export * from './modules/account_kv'
      export * from './modules/auth_sessions'
      export * from './modules/search_history'
      export * from './modules/cache_stores'
    `,
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['better-sqlite3'],
  logLevel: 'silent',
})

const dbMod = { exports: {} as Record<string, unknown> }
new Function('__dirname', '__filename', 'module', 'exports', 'require', bundle.text)(
  dbServiceDir,
  path.join(dbServiceDir, 'db.ts'),
  dbMod,
  dbMod.exports,
  require
)

// Typed accessor for the bundled dbService exports
const db = dbMod.exports as {
  init: (dataPath: string, binding: string, machineId: string, backupPath?: string, cachePath?: string) => Promise<boolean | null>
  closeAllDBs: () => void
  getDB: () => {
    pragma: (sql: string, opts?: { simple?: boolean }) => unknown
    prepare: (sql: string) => { all: (...args: unknown[]) => unknown[]; get: (...args: unknown[]) => unknown }
  }
  getCacheDB: () => {
    pragma: (sql: string, opts?: { simple?: boolean }) => unknown
    prepare: (sql: string) => { all: (...args: unknown[]) => unknown[]; get: (...args: unknown[]) => unknown }
  }
  getAccountDb: () => { get: (sql: string) => unknown }
  runWithAccount: <T>(accountId: string, fn: () => T | Promise<T>) => Promise<T>
  runBackupOnce: (database: unknown, trigger: 'init' | 'interval' | 'event') => Promise<boolean>
  resetBackupTaskState: () => void
  gcOrphanTracks: () => number
  getTrackByKey: (trackKey: string) => { id: string; coverUrl: string | null; name: string } | null
  createUserLists: (position: number, lists: Koda.List.UserListInfo[]) => void
  removeUserLists: (ids: string[]) => void
  musicsAdd: (listId: string, musicInfos: Koda.Music.MusicInfo[], loc: Koda.AddMusicLocationType) => void
  musicsRemove: (listId: string, ids: string[]) => void
  musicsMove: (fromId: string, toId: string, musicInfos: Koda.Music.MusicInfo[], loc: Koda.AddMusicLocationType) => void
  musicsPositionUpdate: (listId: string, pos: number, ids: string[]) => void
  getListMusics: (listId: string) => Koda.Music.MusicInfo[]
  getListMusicsByIds: (listId: string, ids: string[]) => Koda.Music.MusicInfo[]
  getListsFirstMusics: (ids: string[]) => Koda.Music.MusicInfo[][]
  getPlaylistTrackPositions: (listId: string) => Array<{ trackKey: string; position: number }>
  musicPicUpdate: (listId: string, musicId: string, picUrl: string) => Koda.Music.MusicInfo | undefined
  playListOverride: (list: Koda.Player.PlayMusicInfo[]) => void
  playListAdd: (pos: number, list: Koda.Player.PlayMusicInfo[]) => void
  playListUpdate: (list: Koda.Player.PlayMusicInfo[]) => void
  getPlayList: () => Koda.Player.PlayMusicInfo[]
  queryMetadataPlayInfo: () => Koda.Player.SavedPlayInfo
  saveMetadataPlayInfo: (info: Koda.Player.SavedPlayInfo) => void
  queryMetadataPlayTimeMs: () => number
  saveMetadataPlayTimeMs: (ms: number) => void
  queryShuffleOrder: () => string[]
  saveShuffleOrder: (order: string[]) => void
  addMetadataPlayHistoryList: (items: Koda.IPCPlayer.PlayHistoryListItem[]) => void
  queryMetadataPlayHistoryList: () => Koda.IPCPlayer.PlayHistoryListItem[]
  editedLyricSave: (id: string, info: Koda.Music.LyricInfo) => void
  editedLyricUpdate: (id: string, info: Koda.Music.LyricInfo) => void
  getEditedLyric: (id: string) => Koda.Music.LyricInfo
  saveDownloadedLyric: (id: string, info: Koda.Music.LyricInfo) => void
  rawLyricSave: (id: string, info: Koda.Music.LyricInfo) => void
  getPlayerLyric: (id: string) => Koda.Music.LyricInfo
  recordRoamEvent: (ev: {
    fingerprint: string
    name: string
    singer: string
    musicId: string
    source: string
    event: 'complete' | 'skip_early' | 'skip_mid' | 'like' | 'dislike' | 'play_error'
    ratio: number
    ts: number
    tags?: string[]
  }) => void
  upsertRoamWeight: (kind: 'tag' | 'artist' | 'recent' | 'cold_tag', key: string, score: number, extra?: Record<string, unknown>) => void
  getRoamProfile: () => { events: Array<{ fingerprint: string }>; tagWeights: Record<string, { score: number }> }
  recordMonthlyPlay: (data: { musicInfo: Koda.Music.MusicInfo; seconds: number; month: string }) => void
  getMonthlyReport: (month: string) => Koda.IPCPlayer.MonthlyReport
  kvGet: <T>(ns: string, key: string) => T | null
  kvGetNamespace: (ns: string) => Record<string, unknown>
  kvSet: (ns: string, key: string, val: unknown) => void
  kvDelete: (ns: string, key: string) => void
  kvReplaceNamespace: (ns: string, entries: Record<string, unknown>) => void
  authSessionSave: (info: Koda.LoginDevice, max?: number) => void
  authSessionTouch: (clientId: string, ip: string, ua: string, at?: number) => boolean
  authSessionGet: (clientId: string) => Koda.LoginDevice | null
  authSessionList: () => Koda.LoginDevice[]
  authSessionListByAccount: (accountId: string) => Koda.LoginDevice[]
  authSessionDelete: (clientId: string) => boolean
  dlPoolRetain: (kind: 'audio' | 'cover', fileKey: string, scope: string, trackKey?: string, sizeBytes?: number) => void
  dlPoolRelease: (kind: 'audio' | 'cover', fileKey: string, scope: string) => { hadRef: boolean; remainingCount: number }
  dlPoolListFileKeysByPrefix: (kind: 'audio' | 'cover', prefix: string) => string[]
  dlPoolListAllRefs: () => { audio: Record<string, string[]>; covers: Record<string, string[]> }
  dlPoolGetActiveAccounts: () => string[]
  cacheAudioList: () => unknown[]
  cacheAudioUpsert: (row: unknown) => void
  cacheAudioTouch: (key: string, ts: number) => void
  cacheAudioDelete: (key: string) => void
  cacheAudioDeleteMany: (keys: string[]) => void
  cacheAudioClear: () => void
  cacheTrackLoadAllMeta: () => unknown[]
  cacheTrackLoadAllComments: () => unknown[]
  cacheTrackUpsertMeta: (row: unknown) => void
  cacheTrackTouchMeta: (key: string, ts: number) => void
  cacheTrackUpsertComments: (row: unknown) => void
  cacheTrackDelete: (keys: string[]) => void
  cacheTrackPruneExpired: (cutoff: number) => string[]
  cacheTrackClear: () => void
  cacheSourceScoreLoadAll: () => unknown[]
  cacheSourceScoreUpsert: (row: unknown) => void
  cacheSourceScoreReplaceAll: (rows: unknown[]) => void
  cacheRoamGraphLoadAll: (now?: number) => unknown[]
  cacheRoamGraphUpsert: (row: unknown) => void
  cacheRoamGraphPruneExpired: (now?: number) => number
}

const makeTrack = (
  source: 'wy' | 'tx' | 'kg' | 'kw' | 'mg',
  musicId: string,
  name: string,
  singer = 'Singer',
  extra: Record<string, unknown> = {}
): Koda.Music.MusicInfo =>
  ({
    id: `${source}_${musicId}`,
    name,
    singer,
    interval: '03:30',
    meta: {
      source,
      musicId,
      albumName: 'Album',
      qualitys: { '320k': { sizeStr: '8MB' } },
      createTime: 0,
      updateTime: 0,
      posTime: 0,
      ...extra,
    },
  }) as Koda.Music.MusicInfo

test('Wave 2 v1 storage: dual DB pragmas, AccountScopedDb guard, kg FileHash TrackId, sparse REAL rebalance, and orphan track GC', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'koda-v1-storage-'))
  const cacheDir = path.join(dir, 'cache')
  t.after(async () => {
    db.closeAllDBs()
    await fs.rm(dir, { recursive: true, force: true })
  })

  await db.init(dir, nativeBindingRel, 'machine-v1', undefined, cacheDir)

  // Verify pragmas & dead legacy tables are completely gone
  assert.equal(db.getDB().pragma('user_version', { simple: true }), 1)
  assert.equal(db.getDB().pragma('foreign_keys', { simple: true }), 1)
  assert.equal(db.getDB().pragma('journal_mode', { simple: true }), 'wal')
  assert.equal(db.getCacheDB().pragma('user_version', { simple: true }), 1)

  const tableNames = (
    db.getDB().prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>
  ).map((r) => r.name)
  assert.equal(tableNames.includes('download_list'), false)
  assert.equal(tableNames.includes('music_info_other_source'), false)
  assert.equal(tableNames.includes('log'), false)
  assert.equal(tableNames.includes('my_list_music_info_order'), false)

  // Verify queue_items intentionally has NO played column
  const queueCols = (db.getDB().prepare(`PRAGMA table_info("queue_items")`).all() as Array<{ name: string }>).map(
    (c) => c.name
  )
  assert.equal(queueCols.includes('played'), false)
  assert.equal(queueCols.includes('bucket'), true)

  // Verify AccountScopedDb rejects unscoped SQL structurally
  assert.throws(() => db.getAccountDb().get('SELECT * FROM "playlists"'), /must bind @account_id/)

  // 1. kg FileHash canonical TrackId: two versions with same Audioid + different FileHash MUST NOT collide!
  const kgA = makeTrack('kg', '12345', 'Song Version A', 'Artist', { hash: 'aabbccdd11223344' })
  const kgB = makeTrack('kg', '12345', 'Song Version B', 'Artist', { hash: 'eeff001122334455' })
  db.createUserLists(0, [
    {
      id: 'pl-kg',
      name: 'KG Mix',
      type: 'general',
      parentId: null,
      meta: { songCount: 0, pic: '', playCount: 0, createTime: 1, updateTime: 1, posTime: 0, desc: '' },
    },
  ])
  db.musicsAdd('pl-kg', [kgA, kgB], 'bottom')
  const kgList = db.getListMusics('pl-kg')
  assert.equal(kgList.length, 2)
  assert.deepEqual(
    kgList.map((m) => m.id),
    ['kg:12345:aabbccdd11223344', 'kg:12345:eeff001122334455']
  )

  // 2. getListMusicsByIds works directly from SQLite (cold-cache regression fix) & getListsFirstMusics limits to 4
  const byIds = db.getListMusicsByIds('pl-kg', ['kg:12345:eeff001122334455'])
  assert.equal(byIds.length, 1)
  assert.equal(byIds[0].name, 'Song Version B')

  // 3. Sparse REAL ordering + automatic < 1e-6 single-playlist rebalance
  db.createUserLists(0, [
    {
      id: 'pl-sparse',
      name: 'Sparse Test',
      type: 'general',
      parentId: null,
      meta: { songCount: 0, pic: '', playCount: 0, createTime: 1, updateTime: 1, posTime: 0, desc: '' },
    },
  ])
  // Repeatedly prepend 35 tracks to force 1024 / 2^35 < 1e-6 and verify rebalance preserves exact order
  const expectedOrder: string[] = []
  for (let i = 1; i <= 35; i++) {
    const tr = makeTrack('wy', String(1000 + i), `Track ${i}`)
    db.musicsAdd('pl-sparse', [tr], 'top')
    expectedOrder.unshift(`wy:${1000 + i}`)
  }
  const actualTracks = db.getListMusics('pl-sparse')
  assert.deepEqual(
    actualTracks.map((m) => m.id),
    expectedOrder
  )
  const positions = db.getPlaylistTrackPositions('pl-sparse')
  for (let i = 1; i < positions.length; i++) {
    assert.ok(positions[i].position > positions[i - 1].position, 'positions must remain strictly monotonic')
  }
  // Verify LIMIT 4 cover query
  const [firstFour] = db.getListsFirstMusics(['pl-sparse'])
  assert.equal(firstFour.length, 4)
  assert.deepEqual(
    firstFour.map((m) => m.id),
    expectedOrder.slice(0, 4)
  )

  // 4. Shared tracks single-point enrichment & safe orphan GC (NO CASCADE deleting shared tracks!)
  db.musicPicUpdate('pl-kg', 'kg:12345:aabbccdd11223344', 'https://cdn.example/cover-a.jpg')
  assert.equal(db.getTrackByKey('kg:12345:aabbccdd11223344')?.coverUrl, 'https://cdn.example/cover-a.jpg')

  // Reference kgA in Account B's love list, then delete Account A's playlist pl-kg
  await db.runWithAccount('acct_beta_user', () => {
    db.musicsAdd('love', [kgA], 'bottom')
  })
  db.removeUserLists(['pl-kg'])
  // Neither track is deleted immediately by CASCADE
  assert.ok(db.getTrackByKey('kg:12345:aabbccdd11223344'))
  assert.ok(db.getTrackByKey('kg:12345:eeff001122334455'))
  // GC removes ONLY kgB (truly unreferenced across all accounts/tables) and preserves kgA (in acct_beta_user love)
  const gcDeleted = db.gcOrphanTracks()
  assert.equal(gcDeleted, 1)
  assert.ok(db.getTrackByKey('kg:12345:aabbccdd11223344'))
  assert.equal(db.getTrackByKey('kg:12345:eeff001122334455'), null)
})

test('Wave 2 v1 storage: P0 fixes (playListUpdate persistence, user_lyrics 4-col UPDATE), player_state, play_history, roam, stats, auth_sessions, account_kv, asset_pool_refs, cache.db, and backup skip', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'koda-v1-full-'))
  const cacheDir = path.join(dir, 'cache')
  const poolDir = path.join(dir, 'downloads')
  const audioCacheDir = path.join(cacheDir, 'shared')
  t.after(async () => {
    db.closeAllDBs()
    await fs.rm(dir, { recursive: true, force: true })
  })

  await db.init(dir, nativeBindingRel, 'machine-v2', undefined, cacheDir)

  // 1. P0 Regression: playListUpdate MUST persist NEW musicInfo fields to SQLite
  const song1 = makeTrack('tx', '001abc', 'Old Title', 'Old Singer')
  const song2 = makeTrack('wy', '2002', 'UpNext Song', 'Singer 2')
  db.playListOverride([
    { itemId: 'item-1', listId: 'default', source: 'local', playLater: false, played: false, musicInfo: song1 },
    { itemId: 'item-2', listId: 'default', source: 'local', playLater: true, played: false, musicInfo: song2 },
  ])
  db.playListUpdate([
    {
      itemId: 'item-1',
      listId: 'default',
      source: 'local',
      playLater: false,
      played: false,
      musicInfo: { ...song1, name: 'Updated Title', singer: 'Updated Singer' },
    },
  ])
  const reloadedQueue = db.getPlayList()
  // up_next bucket sorts before main bucket
  assert.equal(reloadedQueue[0].itemId, 'item-2')
  assert.equal(reloadedQueue[0].playLater, true)
  const updatedItem = reloadedQueue.find((q) => q.itemId === 'item-1')
  assert.equal(updatedItem?.musicInfo.name, 'Updated Title')
  assert.equal(updatedItem?.musicInfo.singer, 'Updated Singer')

  // 2. player_state absorbs playTimeStore + shuffle_order_json + play_history table
  db.saveMetadataPlayInfo({
    index: 1,
    time: 42,
    maxTime: 210,
    historyIndex: 0,
    lastTrackId: 'tx:001abc',
    isLinkedList: true,
  })
  db.saveMetadataPlayTimeMs(87_000)
  db.saveShuffleOrder(['item-2', 'item-1'])
  assert.equal(db.queryMetadataPlayTimeMs(), 87_000)
  assert.equal(db.queryMetadataPlayInfo().time, 87)
  assert.deepEqual(db.queryShuffleOrder(), ['item-2', 'item-1'])

  db.addMetadataPlayHistoryList([{ id: 'item-1', time: 1700000000000 }])
  assert.deepEqual(db.queryMetadataPlayHistoryList(), [{ id: 'item-1', time: 1700000000000 }])

  // 3. P0 Regression: user_lyrics 4-col CRUD including editedLyricUpdate (previously crashed with `no such column: text`)
  db.editedLyricSave('tx:001abc', {
    name: 'Updated Title',
    singer: 'Updated Singer',
    interval: '03:30',
    lyric: '[00:00.00]v1',
    tlyric: '[00:00.00]t1',
    rlyric: '[00:00.00]r1',
    awlyric: '[0,100]w1',
  })
  db.editedLyricUpdate('tx:001abc', {
    name: 'Updated Title',
    singer: 'Updated Singer',
    interval: '03:30',
    lyric: '[00:00.00]v2',
    tlyric: '[00:00.00]t2',
    rlyric: '[00:00.00]r2',
    awlyric: '[0,200]w2',
  })
  const editedLrc = db.getEditedLyric('tx:001abc')
  assert.equal(editedLrc.lyric, '[00:00.00]v2')
  assert.equal(editedLrc.tlyric, '[00:00.00]t2')
  assert.equal(editedLrc.rlyric, '[00:00.00]r2')
  assert.equal(editedLrc.awlyric, '[0,200]w2')

  // 4. roam_events & roam_weights + track_play_stats_monthly
  db.recordRoamEvent({
    fingerprint: 'fp-1',
    name: 'Updated Title',
    singer: 'Updated Singer',
    musicId: '001abc',
    source: 'tx',
    event: 'complete',
    ratio: 0.95,
    ts: 1700000001000,
    tags: ['华语', '流行'],
  })
  db.upsertRoamWeight('tag', '华语', 4.5)
  const roamProf = db.getRoamProfile()
  assert.equal(roamProf.events.length, 1)
  assert.equal(roamProf.tagWeights['华语']?.score, 4.5)

  const updatedSong1 = { ...song1, name: 'Updated Title', singer: 'Updated Singer' }
  db.recordMonthlyPlay({ musicInfo: updatedSong1, seconds: 210, month: '2027-01' })
  const report = db.getMonthlyReport('2027-01')
  assert.equal(report.totalPlays, 1)
  assert.equal(report.totalSeconds, 210)
  assert.equal(report.topTracks[0]?.name, 'Updated Title')

  // 5. auth_sessions replacing clientInfo.json + LRU cap eviction
  db.authSessionSave({ clientId: 'c1', accountId: 'acct_a', ip: '127.0.0.1', userAgent: 'UA1', timestamp: 100, lastActive: 100 }, 2)
  db.authSessionSave({ clientId: 'c2', accountId: 'acct_b', ip: '127.0.0.2', userAgent: 'UA2', timestamp: 200, lastActive: 200 }, 2)
  db.authSessionTouch('c1', '127.0.0.9', 'UA1-new', 300)
  db.authSessionSave({ clientId: 'c3', accountId: 'acct_a', ip: '127.0.0.3', userAgent: 'UA3', timestamp: 250, lastActive: 250 }, 2)
  // c2 had oldest lastActive (200) so it must be evicted when max=2
  assert.equal(db.authSessionGet('c2'), null)
  assert.equal(db.authSessionGet('c1')?.ip, '127.0.0.9')
  assert.equal(db.authSessionListByAccount('acct_a').length, 2)
  assert.equal(db.authSessionDelete('c3'), true)

  // 6. AccountKvStore strict per-account isolation (including sound_effect!)
  const makeKvBridge = () => ({
    kvGetNamespace: async (ns: string) => db.kvGetNamespace(ns),
    kvSet: async (ns: string, k: string, v: unknown) => db.kvSet(ns, k, v),
    kvDelete: async (ns: string, k: string) => db.kvDelete(ns, k),
    kvReplaceNamespace: async (ns: string, entries: Record<string, unknown>) => db.kvReplaceNamespace(ns, entries),
  })
  const kvAlpha = new AccountKvStore({
    namespace: 'sound_effect',
    runInAccount: (fn) => db.runWithAccount('acct_alpha_kv', fn),
    getDb: makeKvBridge,
  })
  const kvBeta = new AccountKvStore({
    namespace: 'sound_effect',
    runInAccount: (fn) => db.runWithAccount('acct_beta_kv', fn),
    getDb: makeKvBridge,
  })
  kvAlpha.set('eqPreset', [{ id: 'eq1', name: 'Alpha EQ' }])
  await new Promise((r) => setTimeout(r, 20))
  await kvBeta.hydrate()
  assert.equal(kvBeta.get('eqPreset'), null)
  const kvAlphaReloaded = new AccountKvStore({
    namespace: 'sound_effect',
    runInAccount: (fn) => db.runWithAccount('acct_alpha_kv', fn),
    getDb: makeKvBridge,
  })
  await kvAlphaReloaded.hydrate()
  assert.deepEqual(kvAlphaReloaded.get('eqPreset'), [{ id: 'eq1', name: 'Alpha EQ' }])

  // 7. GlobalDownloadFilePool backed by transactional app.db asset_pool_refs (no global-ref-index.json!)
  const pool = new GlobalDownloadFilePool(poolDir, {
    refDb: {
      retain: (k, fk, scope, tk, sz) => db.dlPoolRetain(k, fk, scope, tk, sz),
      release: (k, fk, scope) => db.dlPoolRelease(k, fk, scope),
      listFileKeysByPrefix: (k, p) => db.dlPoolListFileKeysByPrefix(k, p),
      listAllRefs: () => db.dlPoolListAllRefs(),
      getActiveAccounts: () => db.dlPoolGetActiveAccounts(),
    },
  })
  await pool.init()
  const tmpAudio = path.join(dir, 'track.part')
  await fs.writeFile(tmpAudio, Buffer.from('flac-binary-data-123456'))
  const audioKey = buildAudioFileKey('tx:001abc', 'flac', 'flac')
  await pool.adoptFromTemp('audio', tmpAudio, audioKey, 'acct_alpha_kv')
  await pool.retain('audio', audioKey, 'acct_beta_kv')
  // Confirm NO global-ref-index.json was created on disk
  await assert.rejects(fs.stat(path.join(poolDir, 'global-ref-index.json')), { code: 'ENOENT' })
  const reusable = await pool.findReusableAudio('tx:001abc', '320k')
  assert.equal(reusable?.fileKey, audioKey)
  assert.equal(await pool.release('audio', audioKey, 'acct_alpha_kv'), false)
  assert.equal(await pool.release('audio', audioKey, 'acct_beta_kv'), true)

  // 8. Unified cache.db stores: SharedDownloadCache, UnifiedTrackCacheStore (split meta/comments, zero read write-amp), SourceScoreStore, RoamGraphCache
  const audioCache = new SharedDownloadCache({
    dir: audioCacheDir,
    db: {
      list: () => db.cacheAudioList() as never,
      upsert: (e) => db.cacheAudioUpsert(e),
      touch: (k, ts) => db.cacheAudioTouch(k, ts),
      delete: (k) => db.cacheAudioDelete(k),
      deleteMany: (ks) => db.cacheAudioDeleteMany(ks),
      clear: () => db.cacheAudioClear(),
    },
  })
  await audioCache.recover()
  const writer = await audioCache.beginWriter('req1.320k.aaa.mp3', 10, 1, {
    trackKey: 'tx:001abc',
    source: 'tx',
    quality: '320k',
    ext: 'mp3',
  })
  await audioCache.append(writer.entry, Buffer.alloc(10, 7))
  await audioCache.complete(writer.entry)
  audioCache.release(writer.entry)
  assert.equal(db.cacheAudioList().length, 1)

  let commentWrites = 0
  const trackCache = new UnifiedTrackCacheStore()
  trackCache.configure({
    dbBackend: {
      loadAllMeta: () => db.cacheTrackLoadAllMeta() as never,
      loadAllComments: () => db.cacheTrackLoadAllComments() as never,
      upsertMeta: (r) => db.cacheTrackUpsertMeta(r),
      touchMeta: (k, ts) => db.cacheTrackTouchMeta(k, ts),
      upsertComments: (r) => {
        commentWrites += 1
        db.cacheTrackUpsertComments(r)
      },
      deleteTracks: (ks) => db.cacheTrackDelete(ks),
      pruneExpired: (c) => db.cacheTrackPruneExpired(c),
      clear: () => db.cacheTrackClear(),
    },
  })
  await trackCache.init()
  trackCache.recordCover(song1, 'https://cover.example/1.jpg')
  trackCache.recordHotComments(song1, { list: [{ id: 'c1', userName: 'U', text: 'Great' }], total: 1, limit: 50, page: 1 }, Date.now(), true)
  assert.equal(commentWrites, 1)
  // Reading cover & comments MUST NOT rewrite track_hot_comments!
  assert.equal(trackCache.getCoverUrl(song1), 'https://cover.example/1.jpg')
  assert.equal(trackCache.getHotComments(song1)?.list.length, 1)
  assert.equal(commentWrites, 1)
  trackCache.stopTimers()

  const scoreStore = await createDbSourceScoreStore({
    loadAll: () => db.cacheSourceScoreLoadAll() as never,
    upsert: (r) => db.cacheSourceScoreUpsert(r),
    replaceAll: (rs) => db.cacheSourceScoreReplaceAll(rs),
  })
  scoreStore.set({ extensionId: 'ext1', sourceId: 'src1', platform: 'tx', quality: '320k' }, {
    attempts: 2,
    successes: 2,
    failures: 0,
    interruptions: 0,
    canceled: 0,
    consecutiveFailures: 0,
    latencySamples: 1,
    latencyTotalMs: 120,
    latencySamplesMs: [120],
    lastAttemptAt: 1000,
    lastStatsAt: 1000,
    cooldownUntil: 0,
  })
  await scoreStore.flush()
  const reloadedScores = await createDbSourceScoreStore({
    loadAll: () => db.cacheSourceScoreLoadAll() as never,
    upsert: (r) => db.cacheSourceScoreUpsert(r),
  })
  assert.equal(reloadedScores.get({ extensionId: 'ext1', sourceId: 'src1', platform: 'tx', quality: '320k' }).successes, 2)

  const roamCache = await createDbRoamGraphCache({
    loadAll: (n) => db.cacheRoamGraphLoadAll(n) as never,
    upsert: (r) => db.cacheRoamGraphUpsert(r),
    pruneExpired: (n) => db.cacheRoamGraphPruneExpired(n),
  })
  roamCache.setWyMapping('fp-test', { wySongId: '9999', wyArtistId: '88' })
  await roamCache.flush()
  const reloadedRoamCache = await createDbRoamGraphCache({
    loadAll: (n) => db.cacheRoamGraphLoadAll(n) as never,
    upsert: (r) => db.cacheRoamGraphUpsert(r),
  })
  assert.equal(reloadedRoamCache.getWyMapping('fp-test')?.wySongId, '9999')

  // 9. BackupTask skips unchanged app.db backups via change token, backs up after mutation,
  // and does NOT swallow concurrent writes occurring while db.backup() is running
  db.resetBackupTaskState()
  const firstBackup = await db.runBackupOnce(db.getDB(), 'event')
  assert.equal(firstBackup, true)
  const skippedBackup = await db.runBackupOnce(db.getDB(), 'event')
  assert.equal(skippedBackup, false)
  // Mutate app.db and confirm next backup runs
  db.kvSet('ui', 'lastBanner', 'hello-v1')
  const secondBackup = await db.runBackupOnce(db.getDB(), 'event')
  assert.equal(secondBackup, true)

  // Concurrent write during async db.backup() must trigger a follow-up backup instead of being skipped
  db.kvSet('ui', 'lastBanner', 'before-concurrent')
  const realDb = db.getDB() as unknown as { name: string; backup: (dest: string) => Promise<unknown> }
  const wrappedDb = {
    name: realDb.name,
    backup: async (dest: string) => {
      const result = await realDb.backup(dest)
      // Simulate a concurrent write landing after snapshot started
      db.kvSet('ui', 'lastBanner', 'written-during-backup')
      return result
    },
  }
  const concurrentBackup = await db.runBackupOnce(wrappedDb, 'event')
  assert.equal(concurrentBackup, true)
  const followUpBackup = await db.runBackupOnce(realDb, 'event')
  assert.equal(followUpBackup, true)
  const afterFollowUpSkipped = await db.runBackupOnce(realDb, 'event')
  assert.equal(afterFollowUpSkipped, false)
})

test('storage v1: Desktop & Web multi-account AccountKvStore restart persistence, pre-bind safety, and kg musicsMove', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-storage-v1-restart-'))
  const cacheDir = path.join(dir, 'cache')
  const customBackupDir = path.join(dir, 'custom-backups')
  t.after(async () => {
    db.closeAllDBs()
    await fs.rm(dir, { recursive: true, force: true })
  })

  await db.init(dir, nativeBindingRel, 'machine-restart', undefined, cacheDir)

  const makeBridge = () => ({
    kvGetNamespace: async (ns: string) => db.kvGetNamespace(ns),
    kvSet: async (ns: string, k: string, v: unknown) => db.kvSet(ns, k, v),
    kvDelete: async (ns: string, k: string) => db.kvDelete(ns, k),
    kvReplaceNamespace: async (ns: string, entries: Record<string, unknown>) => db.kvReplaceNamespace(ns, entries),
  })

  const createAccountStores = (accountId: string | null, getDb: () => ReturnType<typeof makeBridge> | null) => {
    const run = <T>(fn: () => Promise<T>): Promise<T> =>
      accountId ? db.runWithAccount(accountId, fn) : fn()
    return {
      setting: new AccountKvStore({ namespace: 'settings', runInAccount: run, getDb }),
      soundEffect: new AccountKvStore({ namespace: 'sound_effect', runInAccount: run, getDb }),
      hotKey: new AccountKvStore({ namespace: 'hot_key', runInAccount: run, getDb }),
    }
  }

  // 1. Write distinct custom settings + sound_effect + hot_key for Desktop (__default__) and Web accounts A & B
  const desktopStores = createAccountStores(null, makeBridge)
  const webAStores = createAccountStores('web_acct_a', makeBridge)
  const webBStores = createAccountStores('web_acct_b', makeBridge)

  await Promise.all([
    desktopStores.setting.hydrate(),
    desktopStores.soundEffect.hydrate(),
    desktopStores.hotKey.hydrate(),
    webAStores.setting.hydrate(),
    webAStores.soundEffect.hydrate(),
    webAStores.hotKey.hydrate(),
    webBStores.setting.hydrate(),
    webBStores.soundEffect.hydrate(),
    webBStores.hotKey.hydrate(),
  ])

  desktopStores.setting.set('general', { locale: 'en-us', backupPath: customBackupDir })
  desktopStores.setting.set('playback', { volume: 0.35 })
  desktopStores.soundEffect.set('eqPreset', [{ id: 'desktop-eq', name: 'Desktop EQ' }])
  desktopStores.hotKey.set('local', { enable: true, keys: { play: 'Space' } })

  webAStores.setting.set('general', { locale: 'zh-tw' })
  webAStores.setting.set('playback', { volume: 0.55 })
  webAStores.soundEffect.set('eqPreset', [{ id: 'a-eq', name: 'Web A EQ' }])
  webAStores.hotKey.set('local', { enable: true, keys: { play: 'KeyA' } })

  webBStores.setting.set('general', { locale: 'ja' })
  webBStores.setting.set('playback', { volume: 0.85 })
  webBStores.soundEffect.set('eqPreset', [{ id: 'b-eq', name: 'Web B EQ' }])
  webBStores.hotKey.set('local', { enable: false, keys: { play: 'KeyB' } })

  await Promise.all([
    desktopStores.setting.flush(),
    desktopStores.soundEffect.flush(),
    desktopStores.hotKey.flush(),
    webAStores.setting.flush(),
    webAStores.soundEffect.flush(),
    webAStores.hotKey.flush(),
    webBStores.setting.flush(),
    webBStores.soundEffect.flush(),
    webBStores.hotKey.flush(),
  ])

  // 2. Simulate full restart: close DB, reopen with backupPath omitted (should read persisted backup.backupPath)
  db.closeAllDBs()
  db.resetBackupTaskState()
  const reopened = await db.init(dir, nativeBindingRel, 'machine-restart', undefined, cacheDir)
  assert.equal(reopened, true)
  // Verify Desktop db.init() auto-resolved persisted backup.backupPath from account_kv
  const backupCreated = await db.runBackupOnce(db.getDB(), 'event')
  assert.equal(backupCreated, true)
  const customBackupEntries = await fs.readdir(path.join(customBackupDir, 'db_backups', 'event'))
  assert.ok(customBackupEntries.some((name) => name.startsWith('app.db.') && name.endsWith('.bak')))

  // 3. Pre-bind default override must NOT clobber persisted app.db rows when DB binds & hydrates
  let boundBridge: ReturnType<typeof makeBridge> | null = null
  const desktopRestarted = createAccountStores(null, () => boundBridge)
  desktopRestarted.setting.override({
    general: { locale: 'zh-cn' },
    playback: { volume: 1.0 },
  })
  boundBridge = makeBridge()
  await Promise.all([
    desktopRestarted.setting.hydrate(),
    desktopRestarted.soundEffect.hydrate(),
    desktopRestarted.hotKey.hydrate(),
  ])
  assert.deepEqual(desktopRestarted.setting.get<{ locale: string; backupPath: string }>('general'), {
    locale: 'en-us',
    backupPath: customBackupDir,
  })
  assert.deepEqual(desktopRestarted.setting.get<{ volume: number }>('playback'), {
    volume: 0.35,
  })
  assert.deepEqual(desktopRestarted.soundEffect.get('eqPreset'), [{ id: 'desktop-eq', name: 'Desktop EQ' }])
  assert.deepEqual(desktopRestarted.hotKey.get('local'), { enable: true, keys: { play: 'Space' } })

  // 4. Web multi-account restart & concurrent hydrate deduplication + zero cross-account leakage
  let hydrateCalls = 0
  const countingBridge = () => ({
    ...makeBridge(),
    kvGetNamespace: async (ns: string) => {
      hydrateCalls++
      await new Promise((r) => setTimeout(r, 10))
      return db.kvGetNamespace(ns)
    },
  })
  const webARestarted = createAccountStores('web_acct_a', countingBridge)
  const webBRestarted = createAccountStores('web_acct_b', countingBridge)

  // Concurrent hydrate calls on the same store must deduplicate to a single DB read & mark isBusy() while in flight
  const p1 = webARestarted.setting.hydrate()
  assert.equal(webARestarted.setting.isBusy(), true)
  const p2 = webARestarted.setting.hydrate()
  await Promise.all([p1, p2])
  assert.equal(hydrateCalls, 1)
  assert.equal(webARestarted.setting.isBusy(), false)

  await Promise.all([
    webARestarted.soundEffect.hydrate(),
    webARestarted.hotKey.hydrate(),
    webBRestarted.setting.hydrate(),
    webBRestarted.soundEffect.hydrate(),
    webBRestarted.hotKey.hydrate(),
  ])

  assert.deepEqual(webARestarted.setting.get('general'), { locale: 'zh-tw' })
  assert.deepEqual(webARestarted.setting.get('playback'), { volume: 0.55 })
  assert.deepEqual(webARestarted.soundEffect.get('eqPreset'), [{ id: 'a-eq', name: 'Web A EQ' }])
  assert.deepEqual(webARestarted.hotKey.get('local'), { enable: true, keys: { play: 'KeyA' } })

  assert.deepEqual(webBRestarted.setting.get('general'), { locale: 'ja' })
  assert.deepEqual(webBRestarted.setting.get('playback'), { volume: 0.85 })
  assert.deepEqual(webBRestarted.soundEffect.get('eqPreset'), [{ id: 'b-eq', name: 'Web B EQ' }])
  assert.deepEqual(webBRestarted.hotKey.get('local'), { enable: false, keys: { play: 'KeyB' } })

  // 5. P1 regression: musicsMove with kg track whose info.id omits FileHash but meta.hash is present
  db.createUserLists(0, [
    {
      id: 'pl_move_from',
      name: 'Move From',
      type: 'general',
      parentId: null,
      meta: { songCount: 0, pic: '', playCount: 0, createTime: 1, updateTime: 1, posTime: 0, desc: '' },
    },
    {
      id: 'pl_move_to',
      name: 'Move To',
      type: 'general',
      parentId: null,
      meta: { songCount: 0, pic: '', playCount: 0, createTime: 1, updateTime: 1, posTime: 0, desc: '' },
    },
  ])
  const kgMoveSong = makeTrack('kg', '888999', 'Kugou Move Song', 'KG Artist', { hash: 'KG_HASH_MOVE_1' })
  db.musicsAdd('pl_move_from', [kgMoveSong], 'bottom')
  assert.equal(db.getListMusics('pl_move_from').length, 1)
  db.musicsMove('pl_move_from', 'pl_move_to', [kgMoveSong], 'bottom')
  assert.equal(db.getListMusics('pl_move_from').length, 0, 'source playlist must not retain moved kg track')
  const movedTracks = db.getListMusics('pl_move_to')
  assert.equal(movedTracks.length, 1)
  assert.equal(movedTracks[0]?.id, 'kg:888999:KG_HASH_MOVE_1')
})
