import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const dbServiceDir = path.join(repoRoot, 'packages/shared/app/modules/worker/dbService')
const nativeBindingAbs = path.join(
  repoRoot,
  'node_modules/.pnpm/better-sqlite3@13.2.0/node_modules/better-sqlite3/build/Release/better_sqlite3.node'
)
const nativeBindingRel = path.relative(dbServiceDir, nativeBindingAbs)

const require = createRequire(path.join(dbServiceDir, 'db.ts'))
const Database = require('better-sqlite3')

const { outputFiles: [bundle] } = await build({
  stdin: {
    resolveDir: dbServiceDir,
    contents: `
      export { DB_NAME } from '@any-listen/common/constants'
      export { getDB, init } from './db'
      export { getPlayerLyric, getRawLyric, rawLyricCount, rawLyricSave } from './modules/lyric'
      export { getMusicUrl, musicUrlCount, musicUrlSave } from './modules/music_url'
      export { default as tables, DB_CACHE_TTL_MS, DB_VERSION } from './tables'
    `,
  },
  plugins: [{
    name: 'stub-backup-task',
    setup(build) {
      build.onResolve({ filter: /^\.\/backupTask$/ }, () => ({ path: 'stub-backup-task', namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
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
const { DB_NAME, DB_CACHE_TTL_MS, DB_VERSION, getDB, getMusicUrl, getPlayerLyric, getRawLyric, init, musicUrlCount, musicUrlSave, rawLyricCount, rawLyricSave, tables } = mod.exports

test('dbService migrates v3 to v4 and expires music_url & raw_lyric after 30 days while keeping edited lyrics', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'db-cache-ttl-'))
  t.after(async () => {
    try { getDB()?.close() } catch {}
    await fs.rm(dir, { recursive: true, force: true })
  })

  // Seed a v3 database without "time" columns on music_url and lyric
  const dbPath = path.join(dir, DB_NAME)
  const v3Tables = [...tables.entries()].map(([name, sql]) => {
    if (name === 'music_url') {
      return `CREATE TABLE "music_url" ("id" TEXT NOT NULL, "url" TEXT NOT NULL, UNIQUE("id") ON CONFLICT REPLACE);`
    }
    if (name === 'lyric') {
      return `CREATE TABLE "lyric" ("id" TEXT NOT NULL, "name" TEXT NOT NULL, "singer" TEXT, "interval" TEXT, "lyric" TEXT NOT NULL, "type" TEXT NOT NULL, UNIQUE("id","type") ON CONFLICT REPLACE);`
    }
    return sql
  })
  const seedDb = new Database(dbPath, { nativeBinding: nativeBindingAbs })
  seedDb.exec(`
    ${v3Tables.join('\n')}
    INSERT INTO "main"."metadata" ("field_name", "field_value") VALUES ('db_version', '3');
    INSERT INTO "main"."music_url" ("id", "url") VALUES ('legacy-song', 'https://example.com/legacy.mp3');
    INSERT INTO "main"."lyric" ("id", "name", "singer", "interval", "lyric", "type") VALUES
      ('legacy-raw', 'Song', 'Artist', '03:00', '"[00:00.00]old raw"', 'raw'),
      ('legacy-edited', 'Song', 'Artist', '03:00', '"[00:00.00]user edited"', 'edited');
  `)
  seedDb.close()

  const existed = await init(dir, nativeBindingRel, 'machine-test')
  assert.equal(existed, true)
  const db = getDB()
  const versionRow = db.prepare('SELECT "field_value" FROM "main"."metadata" WHERE "field_name" = ?').get('db_version')
  assert.equal(versionRow?.field_value, DB_VERSION)
  assert.equal(getMusicUrl('legacy-song'), 'https://example.com/legacy.mp3')

  // Save fresh items and backdate expired items > 30 days
  musicUrlSave([{ id: 'fresh-url', url: 'https://example.com/fresh.mp3' }])
  musicUrlSave([{ id: 'stale-url', url: 'https://example.com/stale.mp3' }])
  const expiredAt = Date.now() - DB_CACHE_TTL_MS - 10_000
  db.prepare('UPDATE "main"."music_url" SET "time" = ? WHERE "id" = ?').run(expiredAt, 'stale-url')

  assert.equal(getMusicUrl('fresh-url'), 'https://example.com/fresh.mp3')
  assert.equal(getMusicUrl('stale-url'), null)
  assert.equal(musicUrlCount(), 2) // legacy-song + fresh-url

  rawLyricSave('fresh-lrc', { name: 'F', singer: 'S', interval: '01:00', lyric: '[00:00.00]fresh' })
  rawLyricSave('stale-lrc', { name: 'O', singer: 'S', interval: '01:00', lyric: '[00:00.00]stale' })
  db.prepare('UPDATE "main"."lyric" SET "time" = ? WHERE "id" = ? AND "type" = ?').run(expiredAt, 'stale-lrc', 'raw')
  db.prepare('UPDATE "main"."lyric" SET "time" = ? WHERE "id" = ? AND "type" = ?').run(expiredAt, 'legacy-edited', 'edited')

  assert.equal(getRawLyric('fresh-lrc').lyric, '[00:00.00]fresh')
  assert.equal(getRawLyric('stale-lrc').lyric, '')
  // Edited lyric must never expire even when older than 30 days
  assert.equal(getPlayerLyric('legacy-edited').lyric, '[00:00.00]user edited')
  assert.equal(rawLyricCount(), 2) // legacy-raw + fresh-lrc
})
