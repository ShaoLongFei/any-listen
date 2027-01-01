import { exposeWorker } from '../utils/worker'
import { breakChangeBackup, setBackupPath } from './backupTask'
import { backupDB, closeAllDBs, getDB, init, ping, pruneExpiredCache, runWithAccount } from './db'
import {
  account_kv,
  auth_sessions,
  cache_stores,
  dislike_list,
  download_v2,
  lyric,
  metadata,
  music_library,
  music_url,
  play_count,
  play_list,
  search_history,
  tracks,
} from './modules/index'

const common = {
  init,
  backupDB,
  close: async (): Promise<void> => {
    closeAllDBs()
  },
  ping: async (): Promise<boolean> => ping(),
  pruneExpiredCache: async (): Promise<void> => {
    pruneExpiredCache()
  },
  breakChangeBackup: async () => {
    await breakChangeBackup(getDB())
  },
  setBackupPath: async (backupPath: string) => {
    await setBackupPath(backupPath)
  },
}

const exposedMethods = {
  ...common,
  ...tracks,
  ...metadata,
  ...play_list,
  ...music_library,
  ...lyric,
  ...music_url,
  ...download_v2,
  ...dislike_list,
  ...play_count,
  ...account_kv,
  ...auth_sessions,
  ...search_history,
  ...cache_stores,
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

export type workerDBServiceTypes = typeof common &
  typeof tracks &
  typeof metadata &
  typeof play_list &
  typeof music_library &
  typeof lyric &
  typeof music_url &
  typeof download_v2 &
  typeof dislike_list &
  typeof play_count &
  typeof account_kv &
  typeof auth_sessions &
  typeof search_history &
  typeof cache_stores
