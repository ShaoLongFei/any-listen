import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __filename = fileURLToPath(import.meta.url)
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
      export { createUserLists, getAllUserLists } from './modules/music_library'
      export { editedLyricSave, getPlayerLyric, rawLyricSave } from './modules/lyric'
      export { getMusicUrl, musicUrlSave } from './modules/music_url'
      export { dislikeInfoAdd, getDislikeListInfo } from './modules/dislike_list'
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
const { init, runWithAccount, createUserLists, getAllUserLists, editedLyricSave, getPlayerLyric, rawLyricSave, getMusicUrl, musicUrlSave, dislikeInfoAdd, getDislikeListInfo } = dbMod.exports

test('isolates playlists, dislikes, and edited lyrics per device while sharing musicUrl and raw lyric caches', async () => {
  const dataPath = await fs.mkdtemp(path.join(tmpdir(), 'any-listen-acct-'))
  try {
    await init(dataPath, nativeBindingRel, 'machine-1')

    await runWithAccount('dev_device_alpha_1', async () => {
      await createUserLists(0, [{ id: 'list_alpha', name: 'Alpha Mix', type: 'local', meta: { deviceId: 'dev_device_alpha_1', folderPath: '' } }])
      await dislikeInfoAdd([{ name: 'SkipSong', singer: 'ArtistA' }])
      await editedLyricSave('song_shared', { name: 'Song', singer: 'Singer', interval: '03:00', lyric: '[00:00.00]Alpha custom' })
      await musicUrlSave([{ id: 'song_shared__128k', url: 'https://cdn.example/alpha.mp3' }])
      await rawLyricSave('song_shared', { name: 'Song', singer: 'Singer', interval: '03:00', lyric: '[00:00.00]Shared raw' })
    })

    await runWithAccount('dev_device_beta_2', async () => {
      const lists = await getAllUserLists()
      assert.equal(lists.userList.length, 0)
      const dislike = await getDislikeListInfo()
      assert.equal(dislike.names.length, 0)
      assert.equal(dislike.rules, '')

      assert.equal(await getMusicUrl('song_shared__128k'), 'https://cdn.example/alpha.mp3')
      const lrc = await getPlayerLyric('song_shared')
      assert.equal(lrc.lyric, '[00:00.00]Shared raw')
    })

    await runWithAccount('dev_device_alpha_1', async () => {
      const lists = await getAllUserLists()
      assert.equal(lists.userList.length, 1)
      assert.equal(lists.userList[0].name, 'Alpha Mix')
      const lrc = await getPlayerLyric('song_shared')
      assert.equal(lrc.lyric, '[00:00.00]Alpha custom')
    })
  } finally {
    await fs.rm(dataPath, { recursive: true, force: true })
  }
})
