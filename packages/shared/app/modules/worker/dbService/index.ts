import { exposeWorker } from '../utils/worker'
import { breakChangeBackup, setBackupPath } from './backupTask'
import { init, backupDB, closeAllDBs, getDB, ping, runWithAccount } from './db'
import {
  dislike_list,
  download,
  download_v2,
  lyric,
  metadata,
  music_library,
  music_other_source,
  music_url,
  play_count,
  play_list,
} from './modules/index'

const common = {
  init,
  backupDB,
  close: async (): Promise<void> => {
    closeAllDBs()
  },
  ping: async (): Promise<boolean> => ping(),
  breakChangeBackup: async () => {
    await breakChangeBackup(getDB())
  },
  setBackupPath: async (backupPath: string) => {
    await setBackupPath(backupPath)
  },
}

const exposedMethods = {
  ...common,
  ...metadata,
  ...play_list,
  ...music_library,
  ...lyric,
  ...music_url,
  ...music_other_source,
  ...download,
  ...download_v2,
  ...dislike_list,
  ...play_count,
}

void exposeWorker<{
  inited: () => void
}>({
  ...exposedMethods,
  __withAccount: async (accountId: string, method: keyof typeof exposedMethods, args: unknown[]) => {
    const fn = exposedMethods[method] as ((...params: unknown[]) => unknown) | undefined
    if (typeof fn !== 'function') throw new Error(`Unknown dbService method: ${String(method)}`)
    return runWithAccount(accountId, () => fn(...args))
  },
}).then(({ remote }) => {
  remote.inited()
})

export type workerDBSeriveTypes = typeof common &
  typeof metadata &
  typeof play_list &
  typeof music_library &
  typeof lyric &
  typeof music_url &
  typeof music_other_source &
  typeof download &
  typeof download_v2 &
  typeof dislike_list &
  typeof play_count
