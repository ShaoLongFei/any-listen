import { workers } from '@any-listen/app/modules/worker'

import { sharedHostModules } from '@/app/sharedHostModules'

import { startDBServiceWorker } from './dbService'
import { startExtensionServiceWorker as _startExtensionServiceWorker } from './extenstion'
import { startUtilServiceWorker } from './utilService'

export const startCommonWorkers = async (dataPath: string) => {
  return Promise.all([startDBServiceWorker(dataPath), startUtilServiceWorker()])
}

export const startExtensionServiceWorker = async () => {
  await _startExtensionServiceWorker(sharedHostModules.extension.createExtensionExposeFuncs())
}

export { startDBServiceWorker, startUtilServiceWorker, workers }
