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
const { build } = scriptsRequire('esbuild') as { build: (opts: Record<string, any>) => Promise<{ outputFiles: Array<{ text: string }> }> }
const dbServiceDir = path.join(repoRoot, 'packages/shared/app/modules/worker/dbService')
const nativeBindingAbs = path.join(
  repoRoot,
  'node_modules/.pnpm/better-sqlite3@13.2.0/node_modules/better-sqlite3/build/Release/better_sqlite3.node'
)
const nativeBindingRel = path.relative(dbServiceDir, nativeBindingAbs)

const require = createRequire(path.join(dbServiceDir, 'db.ts'))
const Database = require('better-sqlite3')

const {
  outputFiles: [bundle],
} = await build({
  stdin: {
    resolveDir: dbServiceDir,
    contents: `
      export { DB_NAME } from '@any-listen/common/constants'
      export { getDB, init, runWithAccount } from './db'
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
      export { default as tables, DB_VERSION } from './tables'
      export { default as verifyDB } from './verifyDB'
    `,
  },
  plugins: [
    {
      name: 'stub-backup-task',
      setup(b: any) {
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

const mod = { exports: {} as Record<string, any> }
new Function('__dirname', '__filename', 'module', 'exports', 'require', bundle.text)(
  dbServiceDir,
  path.join(dbServiceDir, 'db.ts'),
  mod,
  mod.exports,
  require
)

const {
  DB_NAME,
  DB_VERSION,
  clearRawLyric,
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
  tables,
  verifyDB,
} = mod.exports

test('download_v2 schema migration, strict single/playlist separation, ref-count GC, and lyric exemption', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-db-'))
  t.after(async () => {
    try {
      getDB()?.close()
    } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  await initDb(dir, nativeBindingRel, 'test-machine')
  assert.equal(DB_VERSION, '5')
  assert.equal(verifyDB(getDB()), true)

  // 1. Track A is both single + in playlist P1; Track B is ONLY in playlist P1
  dlUpsertTrack({
    trackKey: 'wy:101',
    musicId: 'wy_101',
    source: 'wy',
    name: 'A',
    singer: 'S1',
    trackJson: '{"id":"wy_101"}',
    isSingle: true,
    requestedQuality: 'flac',
    actualQuality: 'flac',
    audioFileKey: 'aaaa.flac',
    audioExt: 'flac',
    audioSizeBytes: 1000,
    coverFileKey: 'shared_cover.jpg',
    coverUrl: 'https://example.com/a.jpg',
    hasLyric: true,
    singleAddedAt: 100,
    downloadedAt: 100,
    updatedAt: 100,
  })
  dlUpsertTrack({
    trackKey: 'wy:102',
    musicId: 'wy_102',
    source: 'wy',
    name: 'B',
    singer: 'S2',
    trackJson: '{"id":"wy_102"}',
    isSingle: false,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: 'bbbb.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 500,
    coverFileKey: 'cover_b.jpg',
    hasLyric: true,
    downloadedAt: 101,
    updatedAt: 101,
  })

  // Re-upserting Track A from a playlist must preserve isSingle, singleAddedAt, hasLyric, cover fields,
  // and return replaced old audioFileKey when upgraded.
  const replaced = dlUpsertTrack({
    trackKey: 'wy:101',
    musicId: 'wy_101',
    source: 'wy',
    name: 'A',
    singer: 'S1',
    trackJson: '{"id":"wy_101"}',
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
  assert.equal(trackA?.coverUrl, 'https://example.com/a.jpg')
  assert.equal(dlTotalTrackCount(), 2)

  // Replacing an unreferenced coverFileKey returns the old coverFileKey
  const replacedCover = dlUpsertTrack({
    ...dlGetTrack('wy:102'),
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
      { collectionId: 'online:wy:p1', trackKey: 'wy:101', position: 0, trackJson: '{}', status: 'completed', addedAt: 100 },
      { collectionId: 'online:wy:p1', trackKey: 'wy:102', position: 1, trackJson: '{}', status: 'completed', addedAt: 101 },
    ]
  )
  // Another collection also uses shared_cover.jpg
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

  // Collection meta & track status updates
  const updatedCol = dlUpdateCollectionMeta('online:wy:p1', { name: 'P1 Updated', totalCount: 3 })
  assert.equal(updatedCol?.name, 'P1 Updated')
  assert.equal(updatedCol?.totalCount, 3)
  assert.equal(dlGetCollection('online:wy:p1')?.name, 'P1 Updated')
  dlUpdateCollectionTrackStatus('online:wy:p1', 'wy:102', 'failed')
  assert.equal(
    dlGetCollectionTracks('online:wy:p1').find((item: any) => item.trackKey === 'wy:102')?.status,
    'failed'
  )
  dlUpdateCollectionTrackStatus('online:wy:p1', 'wy:102', 'completed')

  // Singles tab strictly shows only is_single=1 while downloadedQualities covers all downloaded tracks
  const ov1 = dlGetOverview()
  assert.deepEqual(
    ov1.singles.map((s: any) => s.trackKey),
    ['wy:101']
  )
  assert.deepEqual(ov1.downloadedQualities, {
    'wy:101': 'flac24bit',
    'wy:102': '320k',
  })
  assert.equal(ov1.collections.length, 2)
  assert.equal(ov1.totalBytes, 2500)

  // Save downloaded lyrics for both A and B
  saveDownloadedLyric('wy_101', { name: 'A', singer: 'S1', interval: '03:00', lyric: '[00:00.00]downloaded-a' })
  saveDownloadedLyric('wy_102', { name: 'B', singer: 'S2', interval: '03:00', lyric: '[00:00.00]downloaded-b' })

  // Deleting P1 only orphans Track B (Track A still has is_single=1) and deletes B's downloaded lyric
  const orphansAfterCol = dlRemoveCollectionAndCollectOrphans('online:wy:p1')
  assert.deepEqual(orphansAfterCol, [
    { trackKey: 'wy:102', musicId: 'wy_102', audioFileKey: 'bbbb.mp3', coverFileKey: 'cover_b_v2.jpg' },
  ])
  assert.equal(getPlayerLyric('wy_102').lyric, '')

  // Track A's cover is still referenced by user:fav collection, so removing A from singles must NOT return shared_cover.jpg
  const orphansAfterSingle = dlRemoveSingleAndCollectOrphans(['wy:101'])
  assert.deepEqual(orphansAfterSingle, [
    { trackKey: 'wy:101', musicId: 'wy_101', audioFileKey: 'aaaa_hi.flac', coverFileKey: null },
  ])
  assert.equal(getPlayerLyric('wy_101').lyric, '')

  // Test detach track from collection
  dlUpsertTrack({
    trackKey: 'wy:103',
    musicId: 'wy_103',
    source: 'wy',
    name: 'C',
    singer: 'S3',
    trackJson: '{}',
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
    [{ collectionId: 'online:wy:p2', trackKey: 'wy:103', position: 0, trackJson: '{}', status: 'completed', addedAt: 103 }]
  )
  assert.deepEqual(dlDetachTrackFromCollectionAndCollectOrphans('online:wy:p2', 'wy:103'), [
    { trackKey: 'wy:103', musicId: 'wy_103', audioFileKey: 'cccc.mp3', coverFileKey: null },
  ])

  // dlMarkSingle marks an existing playlist-only track as single
  dlUpsertTrack({
    trackKey: 'wy:104',
    musicId: 'wy_104',
    source: 'wy',
    name: 'D',
    singer: 'S4',
    trackJson: '{}',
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

  // Task queue merging & lifecycle
  const t1 = dlUpsertTask({
    taskId: 't1',
    trackKey: 'wy:201',
    musicId: 'wy_201',
    source: 'wy',
    name: 'T1',
    singer: 'S',
    trackJson: '{}',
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

  // Removing single clears targetSingle while keeping remaining collection target
  dlRemoveSingleAndCollectOrphans(['wy:201'])
  assert.equal(dlListTasks()[0]?.targetSingle, false)
  assert.deepEqual(dlListTasks()[0]?.targetCollections, ['online:wy:p2', 'user:fav'])
  // Removing both collections removes the now-targetless task
  dlRemoveCollectionAndCollectOrphans('online:wy:p2')
  assert.deepEqual(dlListTasks()[0]?.targetCollections, ['user:fav'])
  dlRemoveCollectionAndCollectOrphans('user:fav')
  assert.equal(dlListTasks().length, 0)

  // Standalone task delete
  dlUpsertTask({
    taskId: 't3',
    trackKey: 'wy:202',
    musicId: 'wy_202',
    source: 'wy',
    name: 'T3',
    singer: 'S',
    trackJson: '{}',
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

  // Downloaded lyric survives pruneExpiredRawLyrics and clearRawLyric, and priority is edited > downloaded > raw
  rawLyricSave('wy_301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]raw' })
  assert.equal(getPlayerLyric('wy_301').lyric, '[00:00.00]raw')
  saveDownloadedLyric('wy_301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]downloaded' })
  assert.equal(getPlayerLyric('wy_301').lyric, '[00:00.00]downloaded')
  editedLyricSave('wy_301', { name: 'L', singer: 'S', interval: '03:00', lyric: '[00:00.00]edited' })
  assert.equal(getPlayerLyric('wy_301').lyric, '[00:00.00]edited')
  clearRawLyric()
  assert.equal(getPlayerLyric('wy_301').rawlrcInfo?.lyric, '[00:00.00]downloaded')

  saveDownloadedLyric('wy_101', { name: 'A', singer: 'S1', interval: '03:00', lyric: '[00:00.00]hi' })
  getDB().prepare("UPDATE lyric SET time = 1 WHERE id = 'wy_101' AND type = 'downloaded'").run()
  pruneExpiredRawLyrics()
  clearRawLyric()
  assert.equal(getPlayerLyric('wy_101').lyric, '[00:00.00]hi')
  deleteDownloadedLyric('wy_101')
  assert.equal(getPlayerLyric('wy_101').lyric, '')
})

test('dbService migrates v4 database to v5 with all download_v2 tables passing verifyDB and isolates per account', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-v4-'))
  t.after(async () => {
    try {
      getDB()?.close()
    } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  const v4Skip = new Set([
    'downloaded_tracks',
    'idx_dl_tracks_single',
    'download_collections',
    'idx_dl_collections_updated',
    'download_collection_tracks',
    'idx_dl_col_tracks_order',
    'idx_dl_col_tracks_ref',
    'download_tasks',
    'idx_dl_tasks_status',
  ])
  const v4Sql = [...tables.entries()].filter(([name]: [string]) => !v4Skip.has(name)).map(([, sql]: [string, string]) => sql)
  const seedDb = new Database(path.join(dir, DB_NAME), { nativeBinding: nativeBindingAbs })
  seedDb.exec(`
    ${v4Sql.join('\n')}
    INSERT INTO "main"."metadata" ("field_name", "field_value") VALUES ('db_version', '4');
  `)
  seedDb.close()

  const existed = await initDb(dir, nativeBindingRel, 'test-machine')
  assert.equal(existed, true)
  assert.equal(verifyDB(getDB()), true)
  const versionRow = getDB().prepare('SELECT "field_value" FROM "main"."metadata" WHERE "field_name" = ?').get('db_version')
  assert.equal(versionRow?.field_value, '5')

  await runWithAccount('dev_dl_alpha_1', () => {
    dlUpsertTrack({
      trackKey: 'wy:901',
      musicId: 'wy_901',
      source: 'wy',
      name: 'Alpha',
      singer: 'S',
      trackJson: '{}',
      isSingle: true,
      requestedQuality: 'flac',
      actualQuality: 'flac',
      audioFileKey: 'alpha.flac',
      audioExt: 'flac',
      audioSizeBytes: 1234,
      hasLyric: true,
      singleAddedAt: 1,
      downloadedAt: 1,
      updatedAt: 1,
    })
    saveDownloadedLyric('wy_901', { name: 'Alpha', singer: 'S', interval: '01:00', lyric: '[00:00.00]alpha' })
  })

  await runWithAccount('dev_dl_beta_2', () => {
    assert.equal(dlTotalTrackCount(), 0)
    assert.equal(getPlayerLyric('wy_901').lyric, '')
  })

  await runWithAccount('dev_dl_alpha_1', () => {
    assert.equal(dlTotalTrackCount(), 1)
    assert.equal(getPlayerLyric('wy_901').lyric, '[00:00.00]alpha')
  })
})

test('orphan lyric deletion uses track_json id instead of raw music_id and avoids SQL LIKE wildcards', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-regress-'))
  t.after(async () => {
    try {
      getDB()?.close()
    } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  await initDb(dir, nativeBindingRel, 'test-machine')

  // Save downloaded lyrics under both 'wy_101' and another platform's raw '101'
  saveDownloadedLyric('wy_101', { name: 'WY', singer: 'S1', interval: '03:00', lyric: '[00:00.00]wy-lyric' })
  saveDownloadedLyric('101', { name: 'OTHER', singer: 'S2', interval: '03:00', lyric: '[00:00.00]other-lyric' })

  dlUpsertTrack({
    trackKey: 'wy:101',
    musicId: '101',
    source: 'wy',
    name: 'WY',
    singer: 'S1',
    trackJson: JSON.stringify({ id: 'wy_101', meta: { source: 'wy', musicId: '101' } }),
    isSingle: true,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: 'wy101.mp3',
    audioExt: 'mp3',
    audioSizeBytes: 512,
    hasLyric: true,
    singleAddedAt: 1,
    downloadedAt: 1,
    updatedAt: 1,
  })

  dlRemoveSingleAndCollectOrphans(['wy:101'])
  assert.equal(getPlayerLyric('wy_101').lyric, '')
  assert.equal(getPlayerLyric('101').lyric, '[00:00.00]other-lyric')

  // Special characters '%' and '"' in collectionId must match exact JSON element, never SQL LIKE wildcard
  const specialColId = 'online:wy:col%"_special'
  const decoyColId = 'online:wy:colXX"_special'
  dlUpsertCollection(
    {
      collectionId: specialColId,
      kind: 'online',
      sourceListId: 'col%"_special',
      sourcePlatform: 'wy',
      name: 'Special',
      preferredQuality: '320k',
      autoSync: false,
      totalCount: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    []
  )
  dlUpsertCollection(
    {
      collectionId: decoyColId,
      kind: 'online',
      sourceListId: 'colXX"_special',
      sourcePlatform: 'wy',
      name: 'Decoy',
      preferredQuality: '320k',
      autoSync: false,
      totalCount: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    []
  )
  dlUpsertTask({
    taskId: 't-special',
    trackKey: 'wy:501',
    musicId: 'wy_501',
    source: 'wy',
    name: 'Special Track',
    singer: 'S',
    trackJson: JSON.stringify({ id: 'wy_501', meta: { source: 'wy', musicId: '501' } }),
    requestedQuality: '320k',
    targetSingle: false,
    targetCollections: [specialColId, decoyColId],
    status: 'queued',
    progressBytes: 0,
    totalBytes: 100,
    retryCount: 0,
    allowCellular: true,
    createdAt: 1,
    updatedAt: 1,
  })

  dlRemoveCollectionAndCollectOrphans(specialColId)
  assert.deepEqual(dlListTasks()[0]?.targetCollections, [decoyColId])

  dlRemoveCollectionAndCollectOrphans(decoyColId)
  assert.equal(dlListTasks().length, 0)
})
