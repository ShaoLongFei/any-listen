import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const dbServiceDir = path.join(repoRoot, 'packages/shared/app/modules/worker/dbService')
const scriptPath = path.join(repoRoot, 'packages/shared/scripts/test/seed-canary-library.py')
const nativeBindingAbs = path.join(
  repoRoot,
  'node_modules/.pnpm/better-sqlite3@13.2.0/node_modules/better-sqlite3/build/Release/better_sqlite3.node'
)
const nativeBindingRel = path.relative(dbServiceDir, nativeBindingAbs)
const require = createRequire(path.join(dbServiceDir, 'db.ts'))

const { outputFiles: [bundle] } = await build({
  stdin: {
    resolveDir: dbServiceDir,
    contents: `
      export { APP_DB_NAME, DB_SCHEMA_VERSION } from './tables'
      export { closeAllDBs, getDB, init, runWithAccount } from './db'
      export { getAllUserLists, getListMusics } from './modules/music_library'
    `,
  },
  plugins: [{
    name: 'stub-backup-task',
    setup(b) {
      b.onResolve({ filter: /^\.\/backupTask$/ }, () => ({ path: 'stub-backup-task', namespace: 'stub' }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export const initBackupTask = async () => {}; export const initBackupPath = () => {}; export const breakChangeBackup = async () => {}; export const setBackupPath = async () => {};',
      }))
    },
  }],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['better-sqlite3'],
  logLevel: 'silent',
})

const mod = { exports: {} }
new Function('__dirname', '__filename', 'module', 'exports', 'require', bundle.text)(
  dbServiceDir,
  path.join(dbServiceDir, 'db.ts'),
  mod,
  mod.exports,
  require
)
const { APP_DB_NAME, DB_SCHEMA_VERSION, closeAllDBs, getDB, init, runWithAccount, getAllUserLists, getListMusics } = mod.exports

test('seed-canary-library.py seeds and checks a Greenfield Schema v1 app.db with sparse ordering and account scoping', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'koda-canary-'))
  const dataDir = path.join(dir, 'data')
  const cacheDir = path.join(dir, 'cache')
  await fs.mkdir(dataDir, { recursive: true })
  t.after(async () => {
    try { closeAllDBs() } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  await init(dataDir, nativeBindingRel, 'machine-canary', undefined, cacheDir)
  assert.equal(getDB().pragma('user_version', { simple: true }), DB_SCHEMA_VERSION)
  closeAllDBs()

  const dbPath = path.join(dataDir, APP_DB_NAME)

  // Guard: without CANARY_ALLOW_TMP_DIR=1, temp DB path must be rejected
  const rejected = spawnSync('python3', [scriptPath, 'check', dbPath], {
    encoding: 'utf8',
    env: { ...process.env, CANARY_ALLOW_TMP_DIR: '' },
  })
  assert.notEqual(rejected.status, 0)

  const env = { ...process.env, CANARY_ALLOW_TMP_DIR: '1' }

  // Seed default account twice to confirm FK-safe idempotency
  for (let i = 0; i < 2; i++) {
    const seeded = spawnSync('python3', [scriptPath, 'seed', dbPath], { encoding: 'utf8', env })
    assert.equal(seeded.status, 0, seeded.stderr)
    assert.match(seeded.stdout, /schema_v1=ok synthetic list=1 tracks=2 ordered=ok playback_cursor=ok foreign_keys=ok quick_check=ok/)
  }

  // Read-only check
  const checked = spawnSync('python3', [scriptPath, 'check', dbPath], { encoding: 'utf8', env })
  assert.equal(checked.status, 0, checked.stderr)
  assert.match(checked.stdout, /schema_v1=ok/)

  // Also test isolated secondary account_id
  const seededAcct = spawnSync('python3', [scriptPath, 'seed', dbPath, 'acct_canary_2'], { encoding: 'utf8', env })
  assert.equal(seededAcct.status, 0, seededAcct.stderr)
  const checkedAcct = spawnSync('python3', [scriptPath, 'check', dbPath, 'acct_canary_2'], { encoding: 'utf8', env })
  assert.equal(checkedAcct.status, 0, checkedAcct.stderr)

  // Verify real dbService can read back the seeded playlist & ordered tracks cleanly
  await init(dataDir, nativeBindingRel, 'machine-canary', undefined, cacheDir)
  const lists = getAllUserLists()
  assert.ok(lists.userList.some((l) => l.id === 'canary-list' && l.name === 'Canary fixture'))
  const tracks = getListMusics('canary-list')
  assert.deepEqual(
    tracks.map((tr) => [tr.id, tr.name, tr.meta.source]),
    [
      ['kw:canary-track-0', 'Fixture A', 'kw'],
      ['kw:canary-track-1', 'Fixture B', 'kw'],
    ]
  )
  await runWithAccount('acct_canary_2', () => {
    const acctTracks = getListMusics('canary-list')
    assert.equal(acctTracks.length, 2)
  })
  closeAllDBs()
})
