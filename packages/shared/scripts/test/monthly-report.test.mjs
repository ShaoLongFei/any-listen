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
      export { init, runWithAccount } from './db'
      export { recordMonthlyPlay, getMonthlyReport } from './modules/play_count'
    `,
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['better-sqlite3'],
  plugins: [
    {
      name: 'stub-db-deps',
      setup(b) {
        b.onResolve({ filter: /^\.\/backupTask$/ }, () => ({ path: 'backupTask', namespace: 'stub' }))
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export const initBackupTask = async () => {}; export const initBackupPath = () => {}; export const breakChangeBackup = async () => {}; export const setBackupPath = async () => {};',
          loader: 'js',
        }))
        b.onResolve({ filter: /^@any-listen\/nodejs$/ }, () => ({ path: 'nodejs', namespace: 'stub-node' }))
        b.onLoad({ filter: /.*/, namespace: 'stub-node' }, () => ({
          contents: `
            const fs = require('node:fs');
            const path = require('node:path');
            exports.joinPath = (...parts) => path.join(...parts);
            exports.checkAndCreateDir = async (dir) => fs.promises.mkdir(dir, { recursive: true });
            exports.checkPath = async (p) => fs.promises.access(p).then(() => true, () => false);
            exports.fileExists = (p) => fs.existsSync(p);
          `,
          loader: 'js',
        }))
      },
    },
  ],
})

const mod = { exports: {} }
new Function('module', 'exports', 'require', '__dirname', '__filename', bundle.text)(
  mod,
  mod.exports,
  require,
  dbServiceDir,
  path.join(dbServiceDir, 'db.ts')
)
const db = mod.exports

test('recordMonthlyPlay and getMonthlyReport aggregate monthly top tracks/artists isolated per device account', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(tmpdir(), 'any-listen-monthly-'))
  t.after(async () => {
    await fs.rm(dataDir, { recursive: true, force: true })
  })

  await db.init(dataDir, nativeBindingRel, 'machine-monthly')

  const songA = {
    id: 'kw_1',
    name: '晴天',
    singer: '周杰伦',
    interval: '04:29',
    isLocal: false,
    meta: { source: 'kw', musicId: '1', albumName: '叶惠美', qualitys: {} },
  }
  const songB = {
    id: 'wy_2',
    name: '夜曲',
    singer: '周杰伦',
    interval: '03:46',
    isLocal: false,
    meta: { source: 'wy', musicId: '2', albumName: '十一月的萧邦', qualitys: {} },
  }
  const songC = {
    id: 'tx_3',
    name: '富士山下',
    singer: '陈奕迅',
    interval: '04:19',
    isLocal: false,
    meta: { source: 'tx', musicId: '3', albumName: 'Whats Going On', qualitys: {} },
  }

  await db.runWithAccount('dev_device_alpha', () => {
    db.recordMonthlyPlay({ musicInfo: songA, seconds: 260, month: '2026-12' })
    db.recordMonthlyPlay({ musicInfo: songA, seconds: 260, month: '2026-12' })
    db.recordMonthlyPlay({ musicInfo: songB, seconds: 220, month: '2026-12' })
    db.recordMonthlyPlay({ musicInfo: songC, seconds: 240, month: '2026-11' })
  })

  await db.runWithAccount('dev_device_beta', () => {
    db.recordMonthlyPlay({ musicInfo: songC, seconds: 250, month: '2026-12' })
  })

  const alphaDec = await db.runWithAccount('dev_device_alpha', () => db.getMonthlyReport('2026-12'))
  assert.equal(alphaDec.month, '2026-12')
  assert.equal(alphaDec.totalPlays, 3)
  assert.equal(alphaDec.totalSeconds, 740)
  assert.equal(alphaDec.topTracks.length, 2)
  assert.equal(alphaDec.topTracks[0].name, '晴天')
  assert.equal(alphaDec.topTracks[0].count, 2)
  assert.equal(alphaDec.topArtists[0].singer, '周杰伦')
  assert.equal(alphaDec.topArtists[0].count, 3)

  const betaDec = await db.runWithAccount('dev_device_beta', () => db.getMonthlyReport('2026-12'))
  assert.equal(betaDec.totalPlays, 1)
  assert.equal(betaDec.topTracks[0].name, '富士山下')
})
