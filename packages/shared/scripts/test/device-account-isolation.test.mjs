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
      export { closeAllDBs, init, runWithAccount } from './db'
      export { createUserLists, getAllUserLists } from './modules/music_library'
      export { editedLyricSave, getPlayerLyric, rawLyricSave } from './modules/lyric'
      export { getMusicUrl, musicUrlSave } from './modules/music_url'
      export { dislikeInfoAdd, getDislikeListInfo } from './modules/dislike_list'
      export { kvGet, kvSet } from './modules/account_kv'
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

const dbMod = { exports: {} }
new Function('exports', 'require', 'module', '__filename', '__dirname', bundle.text)(
  dbMod.exports,
  require,
  dbMod,
  path.join(dbServiceDir, 'db.ts'),
  dbServiceDir
)
const {
  closeAllDBs,
  init,
  runWithAccount,
  createUserLists,
  getAllUserLists,
  editedLyricSave,
  getPlayerLyric,
  rawLyricSave,
  getMusicUrl,
  musicUrlSave,
  dislikeInfoAdd,
  getDislikeListInfo,
  kvGet,
  kvSet,
} = dbMod.exports

test('isolates playlists, dislikes, edited lyrics, and sound_effect KV per account while sharing musicUrl and raw lyric caches', async () => {
  const dataPath = await fs.mkdtemp(path.join(tmpdir(), 'any-listen-acct-v1-'))
  try {
    await init(dataPath, nativeBindingRel, 'machine-1')

    await runWithAccount('dev_device_alpha_1', async () => {
      createUserLists(0, [{ id: 'list_alpha', name: 'Alpha Mix', type: 'general', parentId: null, meta: {} }])
      await dislikeInfoAdd([{ name: 'SkipSong', singer: 'ArtistA' }])
      editedLyricSave('wy:8888', { name: 'Song', singer: 'Singer', interval: '03:00', lyric: '[00:00.00]Alpha custom' })
      kvSet('sound_effect', 'eqPreset', [{ id: 'bass', name: 'Alpha Bass' }])
      musicUrlSave([{ id: 'wy:8888_128k', url: 'https://cdn.example/alpha.mp3' }])
      rawLyricSave('wy:8888', { name: 'Song', singer: 'Singer', interval: '03:00', lyric: '[00:00.00]Shared raw' })
    })

    await runWithAccount('dev_device_beta_2', async () => {
      const lists = getAllUserLists()
      assert.equal(lists.userList.length, 0)
      const dislike = getDislikeListInfo()
      assert.equal(dislike.names.length, 0)
      assert.equal(dislike.rules, '')
      assert.equal(kvGet('sound_effect', 'eqPreset'), null)

      assert.equal(getMusicUrl('wy:8888_128k'), 'https://cdn.example/alpha.mp3')
      const lrc = getPlayerLyric('wy:8888')
      assert.equal(lrc.lyric, '[00:00.00]Shared raw')
    })

    await runWithAccount('dev_device_alpha_1', async () => {
      const lists = getAllUserLists()
      assert.equal(lists.userList.length, 1)
      assert.equal(lists.userList[0].name, 'Alpha Mix')
      const lrc = getPlayerLyric('wy:8888')
      assert.equal(lrc.lyric, '[00:00.00]Alpha custom')
      assert.deepEqual(kvGet('sound_effect', 'eqPreset'), [{ id: 'bass', name: 'Alpha Bass' }])
    })
  } finally {
    closeAllDBs()
    await fs.rm(dataPath, { recursive: true, force: true })
  }
})
