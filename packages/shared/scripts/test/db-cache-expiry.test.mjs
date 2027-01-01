import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const dbServiceDir = path.join(repoRoot, 'packages/shared/app/modules/worker/dbService')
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
      export { APP_DB_NAME, CACHE_DB_NAME, DB_CACHE_TTL_MS, DB_SCHEMA_VERSION } from './tables'
      export { closeAllDBs, getCacheDB, getDB, init } from './db'
      export { editedLyricSave, getPlayerLyric, getRawLyric, rawLyricCount, rawLyricSave } from './modules/lyric'
      export { getMusicUrl, musicUrlCount, musicUrlSave } from './modules/music_url'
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
const {
  APP_DB_NAME,
  CACHE_DB_NAME,
  DB_CACHE_TTL_MS,
  DB_SCHEMA_VERSION,
  closeAllDBs,
  editedLyricSave,
  getCacheDB,
  getDB,
  getMusicUrl,
  getPlayerLyric,
  getRawLyric,
  init,
  musicUrlCount,
  musicUrlSave,
  rawLyricCount,
  rawLyricSave,
} = mod.exports

test('dual SQLite v1 expires music_url_cache & cached_lyrics after 30 days while keeping user_lyrics and auto-recreates corrupt cache.db', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'db-cache-ttl-v1-'))
  const cacheDir = path.join(dir, 'cache')
  t.after(async () => {
    try { closeAllDBs() } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  const existed = await init(dir, nativeBindingRel, 'machine-test', undefined, cacheDir)
  assert.equal(existed, false)
  assert.equal(getDB().pragma('user_version', { simple: true }), DB_SCHEMA_VERSION)
  assert.equal(getCacheDB().pragma('user_version', { simple: true }), DB_SCHEMA_VERSION)
  await fs.access(path.join(dir, APP_DB_NAME))
  await fs.access(path.join(cacheDir, CACHE_DB_NAME))

  // Save fresh & stale URLs in cache.db
  musicUrlSave([{ id: 'wy:100_320k', url: 'https://example.com/fresh.mp3' }])
  musicUrlSave([{ id: 'wy:101_320k', url: 'https://example.com/stale.mp3' }])
  const expiredAt = Date.now() - DB_CACHE_TTL_MS - 10_000
  getCacheDB().prepare('UPDATE "music_url_cache" SET "updated_at" = ? WHERE "track_key" = ?').run(expiredAt, 'wy:101')

  assert.equal(getMusicUrl('wy:100_320k'), 'https://example.com/fresh.mp3')
  assert.equal(getMusicUrl('wy:101_320k'), null)
  assert.equal(musicUrlCount(), 1)

  // Save raw lyrics in cache.db and edited lyric in app.db
  rawLyricSave('wy:200', { name: 'F', singer: 'S', interval: '01:00', lyric: '[00:00.00]fresh', tlyric: '[00:00.00]trans' })
  rawLyricSave('wy:201', { name: 'O', singer: 'S', interval: '01:00', lyric: '[00:00.00]stale' })
  editedLyricSave('wy:202', { name: 'E', singer: 'S', interval: '01:00', lyric: '[00:00.00]user edited', awlyric: '[0,100]word' })

  getCacheDB().prepare('UPDATE "cached_lyrics" SET "last_access_at" = ? WHERE "track_key" = ?').run(expiredAt, 'wy:201')
  getDB().prepare('UPDATE "user_lyrics" SET "updated_at" = ? WHERE "track_key" = ?').run(expiredAt, 'wy:202')

  assert.equal(getRawLyric('wy:200').lyric, '[00:00.00]fresh')
  assert.equal(getRawLyric('wy:200').tlyric, '[00:00.00]trans')
  assert.equal(getRawLyric('wy:201').lyric, '')
  assert.equal(rawLyricCount(), 1)

  // Edited lyric in app.db never expires and preserves 4-column awlyric
  const edited = getPlayerLyric('wy:202')
  assert.equal(edited.lyric, '[00:00.00]user edited')
  assert.equal(edited.awlyric, '[0,100]word')

  // Corrupt cache.db must auto-recreate cleanly while preserving app.db user_lyrics
  closeAllDBs()
  await fs.writeFile(path.join(cacheDir, CACHE_DB_NAME), 'NOT A VALID SQLITE FILE')
  const reopened = await init(dir, nativeBindingRel, 'machine-test', undefined, cacheDir)
  assert.equal(reopened, true)
  assert.equal(getCacheDB().pragma('user_version', { simple: true }), DB_SCHEMA_VERSION)
  assert.equal(rawLyricCount(), 0)
  assert.equal(getPlayerLyric('wy:202').lyric, '[00:00.00]user edited')
})
