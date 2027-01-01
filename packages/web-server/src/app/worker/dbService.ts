import path from 'node:path'
import nodeProcess from 'node:process'

import { startDBServiceWorker as _startDBServiceWorker, workers } from '@koda/app/modules/worker'
import { DB_NAME } from '@koda/common/constants'
import { getNativeName } from '@koda/nodejs'

// import { log } from '@/shared/log'
import { i18n } from '@/app/i18n'
import { bindAccountKvDb } from '@/app/shared/store'
import { bindAuthSessionsDb } from '@/shared/data'
import { appLog } from '@/shared/log4js'

import { appState } from '../app'

const initServices = async (dataPath: string) => {
  const overrideBinding = nodeProcess.env.ANY_LISTEN_NATIVE_BINDING
  let nativeBindingPath = overrideBinding || `../native/${getNativeName()}/better_sqlite3.node`
  if (import.meta.env.DEV && !overrideBinding) {
    nativeBindingPath = '../node_modules/better-sqlite3/build/Release/better_sqlite3.node'
  }

  let dbFileExists = await workers.dbService.init(
    dataPath,
    nativeBindingPath,
    appState.machineId,
    undefined,
    appState.cacheDataPath
  )
  if (dbFileExists === null) {
    const backupPath = path.join(dataPath, `${DB_NAME}.${Date.now()}.bak`)
    appLog.warn(i18n.t('database_verify_failed'))
    appLog.warn(i18n.t('database_verify_failed_detail', { backupPath }))
    await workers.dbService.backupDB(dataPath, nativeBindingPath, backupPath)
    await workers.dbService.init(
      dataPath,
      nativeBindingPath,
      appState.machineId,
      undefined,
      appState.cacheDataPath
    )
  }
  await Promise.all([
    bindAccountKvDb(workers.dbService),
    bindAuthSessionsDb(workers.dbService),
  ])
}

export const startDBServiceWorker = async (dataPath: string) => {
  return new Promise<void>((resolve, reject) => {
    void _startDBServiceWorker(() => {
      initServices(dataPath).then(resolve).catch(reject)
    }).catch(reject)
  })
}
