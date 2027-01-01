import { unlink } from 'node:fs/promises'
import path from 'node:path'

import { APP_DB_NAME, CACHE_DB_NAME } from '@koda/common/constants'

import { toMD5 } from '.'

export const removeDB = async (dataPath: string) => {
  const appDbPath = path.join(dataPath, APP_DB_NAME)
  const cacheDbPath = path.join(dataPath, CACHE_DB_NAME)
  await Promise.allSettled([
    unlink(appDbPath),
    unlink(`${appDbPath}-wal`),
    unlink(`${appDbPath}-shm`),
    unlink(cacheDbPath),
    unlink(`${cacheDbPath}-wal`),
    unlink(`${cacheDbPath}-shm`),
  ])
}

export const getListDataMD5 = (listData: Koda.List.ListDataFull) => {
  return toMD5(JSON.stringify(listData))
}

export const getDefaultAutoBackupPath = (appDataPath: string) => {
  return path.join(appDataPath, 'backup')
}
