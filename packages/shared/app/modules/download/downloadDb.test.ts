import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../../../..')
const scriptsRequire = createRequire(path.join(repoRoot, 'packages/shared/scripts/package.json'))
const { build } = scriptsRequire('esbuild') as {
  build: (opts: Record<string, unknown>) => Promise<{ outputFiles: Array<{ text: string }> }>
}
const dbServiceDir = path.join(repoRoot, 'packages/shared/app/modules/worker/dbService')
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
      export { APP_DB_NAME, DB_SCHEMA_VERSION } from './tables'
      export { closeAllDBs, getDB, init, runWithAccount } from './db'
      export {
        dlDeleteTask,
        dlDetachTrackFromCollectionAndCollectOrphans,
        dlFindAutoSyncCollectionByUserListId,
        dlGetCollection,
        dlGetCollectionTracks,
        dlGetOverview,
        dlGetTrack,
        dlListTasks,
        dlMarkSingle,
        dlPoolGetActiveAccounts,
        dlPoolListAllRefs,
        dlPoolRelease,
        dlPoolRetain,
        dlRemoveCollectionAndCollectOrphans,
        dlRemoveSingleAndCollectOrphans,
        dlResetInterruptedTasks,
        dlTotalTrackCount,
        dlUpdateCollectionMeta,
        dlUpdateCollectionTrackStatus,
        dlUpdateTaskProgress,
        dlUpdateTaskStatus,
        dlUpsertCollection,
        dlUpsertTask,
        dlUpsertTrack,
      } from './modules/download_v2'
      export {
        clearRawLyric,
        deleteDownloadedLyric,
        editedLyricSave,
        getPlayerLyric,
        pruneExpiredRawLyrics,
        rawLyricSave,
        saveDownloadedLyric,
      } from './modules/lyric'
    `,
  },
  plugins: [
    {
      name: 'stub-backup-task',
      setup(b: {
        onResolve: (opts: { filter: RegExp }, cb: () => { path: string; namespace: string }) => void
        onLoad: (opts: { filter: RegExp; namespace: string }, cb: () => { contents: string }) => void
      }) {
        b.onResolve({ filter: /^\.\/backupTask$/ }, () => ({ path: 'stub-backup-task', namespace: 'stub' }))
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents:
            'export const initBackupTask = async () => {}; export const initBackupPath = () => {}; export const breakChangeBackup = async () => {}; export const setBackupPath = async () => {};',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['better-sqlite3'],
  logLevel: 'silent',
})

const mod = { exports: {} as Record<string, unknown> }
new Function('__dirname', '__filename', 'module', 'exports', 'require', bundle.text)(
  dbServiceDir,
  path.join(dbServiceDir, 'db.ts'),
  mod,
  mod.exports,
  require
)

const {
  DB_SCHEMA_VERSION,
  clearRawLyric,
  closeAllDBs,
  deleteDownloadedLyric,
  dlDeleteTask,
  dlDetachTrackFromCollectionAndCollectOrphans,
  dlFindAutoSyncCollectionByUserListId,
  dlGetCollection,
  dlGetCollectionTracks,
  dlGetOverview,
  dlGetTrack,
  dlListTasks,
  dlMarkSingle,
  dlPoolGetActiveAccounts,
  dlPoolListAllRefs,
  dlPoolRelease,
  dlPoolRetain,
  dlRemoveCollectionAndCollectOrphans,
  dlRemoveSingleAndCollectOrphans,
  dlResetInterruptedTasks,
  dlTotalTrackCount,
  dlUpdateCollectionMeta,
  dlUpdateCollectionTrackStatus,
  dlUpdateTaskProgress,
  dlUpdateTaskStatus,
  dlUpsertCollection,
  dlUpsertTask,
  dlUpsertTrack,
  editedLyricSave,
  getDB,
  getPlayerLyric,
  init: initDb,
  pruneExpiredRawLyrics,
  rawLyricSave,
  runWithAccount,
  saveDownloadedLyric,
} = mod.exports as unknown as {
  DB_SCHEMA_VERSION: number
  clearRawLyric: () => void
  closeAllDBs: () => void
  deleteDownloadedLyric: (id: string) => void
  dlDeleteTask: (taskId: string) => void
  dlDetachTrackFromCollectionAndCollectOrphans: (collectionId: string, trackKey: string) => Koda.DownloadV2.DownloadOrphanAsset[]
  dlFindAutoSyncCollectionByUserListId: (userListId: string) => Koda.DownloadV2.DownloadCollectionRecord | null
  dlGetCollection: (collectionId: string) => Koda.DownloadV2.DownloadCollectionRecord | null
  dlGetCollectionTracks: (collectionId: string) => Koda.DownloadV2.DownloadCollectionTrackRecord[]
  dlGetOverview: () => Koda.DownloadV2.DownloadOverview
  dlGetTrack: (trackKey: string) => Koda.DownloadV2.DownloadedTrackRecord | null
  dlListTasks: () => Koda.DownloadV2.DownloadTaskRecord[]
  dlMarkSingle: (trackKey: string, now?: number) => Koda.DownloadV2.DownloadedTrackRecord | null
  dlPoolGetActiveAccounts: () => string[]
  dlPoolListAllRefs: () => { audio: Record<string, string[]>; covers: Record<string, string[]> }
  dlPoolRelease: (kind: 'audio' | 'cover', fileKey: string, scope: string) => { hadRef: boolean; remainingCount: number }
  dlPoolRetain: (kind: 'audio' | 'cover', fileKey: string, scope: string, trackKey?: string, sizeBytes?: number) => void
  dlRemoveCollectionAndCollectOrphans: (collectionId: string) => Koda.DownloadV2.DownloadOrphanAsset[]
  dlRemoveSingleAndCollectOrphans: (trackKeys: string[]) => Koda.DownloadV2.DownloadOrphanAsset[]
  dlResetInterruptedTasks: () => number
  dlTotalTrackCount: () => number
  dlUpdateCollectionMeta: (collectionId: string, patch: Record<string, unknown>) => Koda.DownloadV2.DownloadCollectionRecord | null
  dlUpdateCollectionTrackStatus: (collectionId: string, trackKey: string, status: Koda.DownloadV2.DownloadCollectionTrackStatus) => void
  dlUpdateTaskProgress: (taskId: string, progressBytes: number, totalBytes: number) => void
  dlUpdateTaskStatus: (taskId: string, patch: Record<string, unknown>) => void
  dlUpsertCollection: (col: Koda.DownloadV2.DownloadCollectionRecord, tracks: Koda.DownloadV2.DownloadCollectionTrackRecord[]) => void
  dlUpsertTask: (task: Koda.DownloadV2.DownloadTaskRecord) => Koda.DownloadV2.DownloadTaskRecord
  dlUpsertTrack: (record: Koda.DownloadV2.DownloadedTrackRecord) => Koda.DownloadV2.DownloadReplacedAssets
  editedLyricSave: (id: string, info: Koda.Music.LyricInfo) => void
  getDB: () => { pragma: (sql: string, opts?: { simple: boolean }) => unknown; prepare: (sql: string) => { run: () => void } }
  getPlayerLyric: (id: string) => Koda.Music.LyricInfo
  init: (dir: string, binding: string, machineId: string) => Promise<boolean | null>
  pruneExpiredRawLyrics: () => void
  rawLyricSave: (id: string, info: Koda.Music.LyricInfo) => void
  runWithAccount: <T>(accountId: string, fn: () => T | Promise<T>) => Promise<T>
  saveDownloadedLyric: (id: string, info: Koda.Music.LyricInfo) => void
}

test('normalized download_v2 schema, strict single/playlist separation, ref-count GC, download_task_targets CASCADE, and lyric exemption', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-db-v1-'))
  t.after(async () => {
    try {
      closeAllDBs()
    } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  await initDb(dir, nativeBindingRel, 'test-machine')
  assert.equal(DB_SCHEMA_VERSION, 1)
  assert.equal(getDB().pragma('user_version', { simple: true }), 1)

  const makeTestMusic = (id: string, name: string, singer: string): Koda.Music.MusicInfo => ({
    id,
    name,
    singer,
    interval: '03:00',
    meta: { source: 'wy', musicId: id.replace(/^wy:/, ''), albumName: '', createTime: 0, updateTime: 0, posTime: 0 },
  })

  // 1. Track A is both single + in playlist P1; Track B is ONLY in playlist P1
  dlUpsertTrack({
    trackKey: 'wy:101',
    musicId: 'wy:101',
    source: 'wy',
    name: 'A',
    singer: 'S1',
    track: makeTestMusic('wy:101', 'A', 'S1'),
    isSingle: true,
    requestedQuality: 'flac',
    actualQuality: 'flac',
    audioFileKey: 'aaaa.flac',
    audioExt: 'flac',
    audioSizeBytes: 1000,
    coverFileKey: 'shared_cover.jpg',
    coverSizeBytes: 120,
    coverUrl: 'https://example.com/a.jpg',
    hasLyric: true,
    singleAddedAt: 100,
    downloadedAt: 100,
    updatedAt: 100,
  })
  dlUpsertTrack({
    trackKey: 'wy:102',
    musicId: 'wy:102',
    source: 'wy',
    name: 'B',
    singer: 'S2',
    track: makeTestMusic('wy:102', 'B', 'S2'),
    isSingle: false,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: 'bbbb.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 500,
    coverFileKey: 'cover_b.jpg',
    coverSizeBytes: 80,
    hasLyric: true,
    downloadedAt: 101,
    updatedAt: 101,
  })

  // Re-upserting Track A from a playlist preserves isSingle, singleAddedAt, hasLyric, cover fields, coverSizeBytes,
  // and returns replaced old audioFileKey when upgraded.
  const replaced = dlUpsertTrack({
    trackKey: 'wy:101',
    musicId: 'wy:101',
    source: 'wy',
    name: 'A',
    singer: 'S1',
    track: makeTestMusic('wy:101', 'A', 'S1'),
    isSingle: false,
    requestedQuality: 'flac24bit',
    actualQuality: 'flac24bit',
    audioFileKey: 'aaaa_hi.flac',
    audioExt: 'flac',
    audioSizeBytes: 2000,
    hasLyric: false,
    downloadedAt: 120,
    updatedAt: 120,
  })
  assert.deepEqual(replaced, { audioFileKey: 'aaaa.flac', coverFileKey: null })
  const trackA = dlGetTrack('wy:101')
  assert.equal(trackA?.isSingle, true)
  assert.equal(trackA?.singleAddedAt, 100)
  assert.equal(trackA?.hasLyric, true)
  assert.equal(trackA?.coverFileKey, 'shared_cover.jpg')
  assert.equal(trackA?.coverSizeBytes, 120)
  assert.equal(trackA?.coverUrl, 'https://example.com/a.jpg')
  assert.equal(dlTotalTrackCount(), 2)

  // Replacing an unreferenced coverFileKey returns the old coverFileKey
  const replacedCover = dlUpsertTrack({
    ...dlGetTrack('wy:102')!,
    coverFileKey: 'cover_b_v2.jpg',
    updatedAt: 125,
  })
  assert.deepEqual(replacedCover, { audioFileKey: null, coverFileKey: 'cover_b.jpg' })

  dlUpsertCollection(
    {
      collectionId: 'online:wy:p1',
      kind: 'online',
      sourceListId: 'p1',
      sourcePlatform: 'wy',
      name: 'P1',
      preferredQuality: 'flac',
      autoSync: false,
      totalCount: 2,
      coverFileKey: 'shared_cover.jpg',
      createdAt: 100,
      updatedAt: 100,
    },
    [
      { collectionId: 'online:wy:p1', trackKey: 'wy:101', position: 0, musicInfo: makeTestMusic('wy:101', 'A', 'S1'), status: 'completed', addedAt: 100 },
      { collectionId: 'online:wy:p1', trackKey: 'wy:102', position: 1, musicInfo: makeTestMusic('wy:102', 'B', 'S2'), status: 'completed', addedAt: 101 },
    ]
  )
  dlUpsertCollection(
    {
      collectionId: 'user:fav',
      kind: 'user',
      sourceListId: 'fav',
      name: 'Fav',
      preferredQuality: '320k',
      autoSync: true,
      totalCount: 0,
      coverFileKey: 'shared_cover.jpg',
      createdAt: 102,
      updatedAt: 102,
    },
    []
  )

  assert.equal(dlFindAutoSyncCollectionByUserListId('fav')?.collectionId, 'user:fav')
  assert.equal(dlFindAutoSyncCollectionByUserListId('p1'), null)

  const updatedCol = dlUpdateCollectionMeta('online:wy:p1', { name: 'P1 Updated', totalCount: 3 })
  assert.equal(updatedCol?.name, 'P1 Updated')
  assert.equal(updatedCol?.totalCount, 3)
  assert.equal(dlGetCollection('online:wy:p1')?.name, 'P1 Updated')
  dlUpdateCollectionTrackStatus('online:wy:p1', 'wy:102', 'failed')
  assert.equal(
    dlGetCollectionTracks('online:wy:p1').find((item) => item.trackKey === 'wy:102')?.status,
    'failed'
  )
  dlUpdateCollectionTrackStatus('online:wy:p1', 'wy:102', 'completed')

  // totalBytes includes both audio_size_bytes + cover_size_bytes (2000+120 + 500+80 = 2700)
  const ov1 = dlGetOverview()
  assert.deepEqual(
    ov1.singles.map((s) => s.trackKey),
    ['wy:101']
  )
  assert.deepEqual(ov1.downloadedQualities, {
    'wy:101': 'flac24bit',
    'wy:102': '320k',
  })
  assert.equal(ov1.collections.length, 2)
  assert.equal(ov1.totalBytes, 2700)

  // Save downloaded lyrics for both A and B (canonical keys)
  saveDownloadedLyric('wy:101', { name: 'A', singer: 'S1', interval: '03:00', lyric: '[00:00.00]downloaded-a' })
  saveDownloadedLyric('wy:102', { name: 'B', singer: 'S2', interval: '03:00', lyric: '[00:00.00]downloaded-b' })

  const orphansAfterCol = dlRemoveCollectionAndCollectOrphans('online:wy:p1')
  assert.deepEqual(orphansAfterCol, [
    { trackKey: 'wy:102', musicId: 'wy:102', audioFileKey: 'bbbb.mp3', coverFileKey: 'cover_b_v2.jpg' },
  ])
  assert.equal(getPlayerLyric('wy:102').lyric, '')

  const orphansAfterSingle = dlRemoveSingleAndCollectOrphans(['wy:101'])
  assert.deepEqual(orphansAfterSingle, [
    { trackKey: 'wy:101', musicId: 'wy:101', audioFileKey: 'aaaa_hi.flac', coverFileKey: null },
  ])
  assert.equal(getPlayerLyric('wy:101').lyric, '')

  // Test detach track from collection
  dlUpsertTrack({
    trackKey: 'wy:103',
    musicId: 'wy:103',
    source: 'wy',
    name: 'C',
    singer: 'S3',
    track: makeTestMusic('wy:103', 'C', 'S3'),
    isSingle: false,
    requestedQuality: '128k',
    actualQuality: '128k',
    audioFileKey: 'cccc.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 300,
    hasLyric: false,
    downloadedAt: 103,
    updatedAt: 103,
  })
  dlUpsertCollection(
    {
      collectionId: 'online:wy:p2',
      kind: 'online',
      sourceListId: 'p2',
      sourcePlatform: 'wy',
      name: 'P2',
      preferredQuality: '128k',
      autoSync: false,
      totalCount: 1,
      createdAt: 103,
      updatedAt: 103,
    },
    [{ collectionId: 'online:wy:p2', trackKey: 'wy:103', position: 0, musicInfo: makeTestMusic('wy:103', 'C', 'S3'), status: 'completed', addedAt: 103 }]
  )
  assert.deepEqual(dlDetachTrackFromCollectionAndCollectOrphans('online:wy:p2', 'wy:103'), [
    { trackKey: 'wy:103', musicId: 'wy:103', audioFileKey: 'cccc.mp3', coverFileKey: null },
  ])

  // dlMarkSingle
  dlUpsertTrack({
    trackKey: 'wy:104',
    musicId: 'wy:104',
    source: 'wy',
    name: 'D',
    singer: 'S4',
    track: makeTestMusic('wy:104', 'D', 'S4'),
    isSingle: false,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: 'dddd.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 400,
    hasLyric: false,
    downloadedAt: 104,
    updatedAt: 104,
  })
  assert.equal(dlMarkSingle('wy:104', 200)?.isSingle, true)
  assert.equal(dlGetTrack('wy:104')?.singleAddedAt, 200)

  // Task queue merging & ON DELETE CASCADE via download_task_targets
  const t1 = dlUpsertTask({
    taskId: 't1',
    trackKey: 'wy:201',
    musicId: 'wy:201',
    source: 'wy',
    name: 'T1',
    singer: 'S',
    track: makeTestMusic('wy:201', 'T1', 'S'),
    requestedQuality: '320k',
    targetSingle: true,
    targetCollections: ['online:wy:p2'],
    status: 'queued',
    progressBytes: 0,
    totalBytes: 1000,
    retryCount: 0,
    allowCellular: false,
    createdAt: 100,
    updatedAt: 100,
  })
  const merged = dlUpsertTask({
    ...t1,
    taskId: 't2',
    requestedQuality: 'flac',
    targetSingle: false,
    targetCollections: ['user:fav'],
    updatedAt: 110,
  })
  assert.equal(merged.taskId, 't1')
  assert.equal(merged.requestedQuality, 'flac')
  assert.equal(merged.targetSingle, true)
  assert.deepEqual(merged.targetCollections.sort(), ['online:wy:p2', 'user:fav'])
  dlUpdateTaskProgress('t1', 500, 1000)
  dlUpdateTaskStatus('t1', { status: 'downloading', errorMessage: null })
  assert.equal(dlListTasks()[0]?.progressBytes, 500)
  assert.equal(dlListTasks()[0]?.status, 'downloading')
  assert.equal(dlResetInterruptedTasks(), 1)
  assert.equal(dlListTasks()[0]?.status, 'queued')
  assert.deepEqual(dlPoolGetActiveAccounts(), ['__default__'])

  dlRemoveSingleAndCollectOrphans(['wy:201'])
  assert.equal(dlListTasks()[0]?.targetSingle, false)
  assert.deepEqual(dlListTasks()[0]?.targetCollections, ['online:wy:p2', 'user:fav'])
  dlRemoveCollectionAndCollectOrphans('online:wy:p2')
  assert.deepEqual(dlListTasks()[0]?.targetCollections, ['user:fav'])
  dlRemoveCollectionAndCollectOrphans('user:fav')
  assert.equal(dlListTasks().length, 0)

  dlUpsertTask({
    taskId: 't3',
    trackKey: 'wy:202',
    musicId: 'wy:202',
    source: 'wy',
    name: 'T3',
    singer: 'S',
    track: makeTestMusic('wy:202', 'T3', 'S'),
    requestedQuality: '128k',
    targetSingle: true,
    targetCollections: [],
    status: 'queued',
    progressBytes: 0,
    totalBytes: 500,
    retryCount: 0,
    allowCellular: false,
    createdAt: 120,
    updatedAt: 120,
  })
  dlDeleteTask('t3')
  assert.equal(dlListTasks().length, 0)

  // Downloaded lyric survives pruneExpiredRawLyrics and clearRawLyric, priority edited > downloaded > raw
  rawLyricSave('wy:301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]raw' })
  assert.equal(getPlayerLyric('wy:301').lyric, '[00:00.00]raw')
  saveDownloadedLyric('wy:301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]downloaded' })
  assert.equal(getPlayerLyric('wy:301').lyric, '[00:00.00]downloaded')
  editedLyricSave('wy:301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]edited' })
  assert.equal(getPlayerLyric('wy:301').lyric, '[00:00.00]edited')
  clearRawLyric()
  assert.equal(getPlayerLyric('wy:301').rawlrcInfo?.lyric, '[00:00.00]downloaded')

  saveDownloadedLyric('wy:101', { name: 'A', singer: 'S1', interval: '03:00', lyric: '[00:00.00]hi' })
  getDB().prepare("UPDATE user_lyrics SET updated_at = 1 WHERE track_key = 'wy:101' AND kind = 'downloaded'").run()
  pruneExpiredRawLyrics()
  clearRawLyric()
  assert.equal(getPlayerLyric('wy:101').lyric, '[00:00.00]hi')
  deleteDownloadedLyric('wy:101')
  assert.equal(getPlayerLyric('wy:101').lyric, '')
})

test('single app.db isolates downloads, user_lyrics, and asset_pool_refs across accounts', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-acct-v1-'))
  t.after(async () => {
    try {
      closeAllDBs()
    } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  await initDb(dir, nativeBindingRel, 'test-machine')

  await runWithAccount('dev_dl_alpha_1', () => {
    dlUpsertTrack({
      trackKey: 'wy:901',
      musicId: 'wy:901',
      source: 'wy',
      name: 'Alpha',
      singer: 'S',
      track: {
        id: 'wy:901',
        name: 'Alpha',
        singer: 'S',
        interval: '01:00',
        meta: { source: 'wy', musicId: '901', albumName: '', createTime: 0, updateTime: 0, posTime: 0 },
      },
      isSingle: true,
      requestedQuality: 'flac',
      actualQuality: 'flac',
      audioFileKey: '0123456789abcdef0123456789abcdef.flac',
      audioExt: 'flac',
      audioSizeBytes: 1234,
      hasLyric: true,
      singleAddedAt: 1,
      downloadedAt: 1,
      updatedAt: 1,
    })
    saveDownloadedLyric('wy:901', { name: 'Alpha', singer: 'S', interval: '01:00', lyric: '[00:00.00]alpha' })
  })

  await runWithAccount('dev_dl_beta_2', () => {
    assert.equal(dlTotalTrackCount(), 0)
    assert.equal(getPlayerLyric('wy:901').lyric, '')
  })

  await runWithAccount('dev_dl_alpha_1', () => {
    assert.equal(dlTotalTrackCount(), 1)
    assert.equal(getPlayerLyric('wy:901').lyric, '[00:00.00]alpha')
  })

  // Transactional asset_pool_refs multi-account reference counting
  dlPoolRetain('audio', '0123456789abcdef0123456789abcdef.flac', 'dev_dl_alpha_1', 'wy:901', 1234)
  dlPoolRetain('audio', '0123456789abcdef0123456789abcdef.flac', 'dev_dl_beta_2', 'wy:901', 1234)
  assert.deepEqual(dlPoolListAllRefs().audio['0123456789abcdef0123456789abcdef.flac'], [
    'dev_dl_alpha_1',
    'dev_dl_beta_2',
  ])
  assert.deepEqual(dlPoolRelease('audio', '0123456789abcdef0123456789abcdef.flac', 'dev_dl_alpha_1'), {
    hadRef: true,
    remainingCount: 1,
  })
  assert.deepEqual(dlPoolRelease('audio', '0123456789abcdef0123456789abcdef.flac', 'dev_dl_beta_2'), {
    hadRef: true,
    remainingCount: 0,
  })
})
