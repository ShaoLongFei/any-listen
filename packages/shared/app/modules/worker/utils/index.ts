import path from 'node:path'
import { Worker } from 'node:worker_threads'

import { createMessage2Call, createProxyCallback } from 'message2call'

// import dbService from '../dbService/index'

export declare type DBServiceTypes = WrapPromiseRecord<Koda.WorkerDBServiceListTypes>
export declare type UtilServiceTypes = WrapPromiseRecord<Koda.WorkerUtilServiceTypes>
export declare type ExtensionServiceTypes = WrapPromiseRecord<Koda.WorkerExtensionServiceTypes>

let dbAccountResolver: (() => string | undefined) | null = null
const ACCOUNT_BYPASS_METHODS = new Set<string | symbol>([
  'init',
  'backupDB',
  'close',
  'ping',
  'pruneExpiredCache',
  'setBackupPath',
  '__withAccount',
  'then',
  'gcOrphanTracks',
  'authSessionSave',
  'authSessionTouch',
  'authSessionGet',
  'authSessionExists',
  'authSessionList',
  'authSessionListByAccount',
  'authSessionDelete',
  'dlPoolRetain',
  'dlPoolRelease',
  'dlPoolListFileKeysByPrefix',
  'dlPoolListAllRefs',
  'dlPoolGetActiveAccounts',
  'cacheAudioList',
  'cacheAudioGet',
  'cacheAudioUpsert',
  'cacheAudioTouch',
  'cacheAudioDelete',
  'cacheAudioDeleteMany',
  'cacheAudioClear',
  'cacheTrackLoadAllMeta',
  'cacheTrackGetMeta',
  'cacheTrackUpsertMeta',
  'cacheTrackTouchMeta',
  'cacheTrackGetComments',
  'cacheTrackLoadAllComments',
  'cacheTrackUpsertComments',
  'cacheTrackDelete',
  'cacheTrackPruneExpired',
  'cacheTrackClear',
  'cacheSourceScoreLoadAll',
  'cacheSourceScoreUpsert',
  'cacheSourceScoreReplaceAll',
  'cacheSourceScoreClear',
  'cacheRoamGraphLoadAll',
  'cacheRoamGraphGet',
  'cacheRoamGraphUpsert',
  'cacheRoamGraphPruneExpired',
  'cacheRoamGraphClear',
])
const activeWorkers = new Set<Worker>()

const trackWorker = (worker: Worker) => {
  activeWorkers.add(worker)
  worker.once('exit', () => {
    activeWorkers.delete(worker)
  })
}

export const terminateAllWorkers = async (): Promise<void> => {
  const list = [...activeWorkers]
  activeWorkers.clear()
  await Promise.allSettled(list.map((w) => w.terminate()))
}

export const setDBAccountResolver = (resolver: (() => string | undefined) | null) => {
  dbAccountResolver = resolver
}

export const createDBServiceWorker = (onInited: () => void): DBServiceTypes => {
  const worker: Worker = new Worker(path.join(__dirname, './db-service.worker'))
  trackWorker(worker)
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<DBServiceTypes>({
    exposeObj: {
      inited() {
        onInited()
      },
    },
    isSendErrorStack: true,
    timeout: 0,
    sendMessage(message) {
      subChannel.port2.postMessage(message)
    },
  })
  subChannel.port2.on('message', (message) => {
    msg2call.message(message)
  })
  worker.postMessage(subChannel.port1, [subChannel.port1])
  worker.on('error', (err) => {
    console.error('[db-service.worker] error:', err)
  })
  worker.on('exit', () => {
    msg2call.destroy()
    subChannel.port2.close()
  })
  return new Proxy(msg2call.remote, {
    get(target, prop, receiver) {
      if (typeof prop !== 'string' || ACCOUNT_BYPASS_METHODS.has(prop)) {
        return Reflect.get(target, prop, receiver)
      }
      return (...args: unknown[]) => {
        const accountId = dbAccountResolver?.()
        if (accountId) {
          return (
            target as unknown as {
              __withAccount: (id: string, method: string, params: unknown[]) => Promise<unknown>
            }
          ).__withAccount(accountId, prop, args)
        }
        const fn = Reflect.get(target, prop, receiver) as (...params: unknown[]) => unknown
        return fn(...args)
      }
    },
  })
}

export const createUtilServiceWorker = (
  onInited: () => void,
  exposedFuncs: Omit<Koda.WorkerUtilServiceExposedTypes, 'inited'>
): UtilServiceTypes => {
  const worker: Worker = new Worker(path.join(__dirname, './util-service.worker'))
  trackWorker(worker)
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<UtilServiceTypes>({
    exposeObj: {
      inited() {
        onInited()
      },
      ...exposedFuncs,
    },
    isSendErrorStack: true,
    timeout: 0,
    sendMessage(message) {
      subChannel.port2.postMessage(message)
    },
  })
  subChannel.port2.on('message', (message) => {
    msg2call.message(message)
  })
  worker.postMessage(subChannel.port1, [subChannel.port1])
  worker.on('error', (err) => {
    console.error('[util-service.worker] error:', err)
  })
  worker.on('exit', () => {
    msg2call.destroy()
    subChannel.port2.close()
  })
  return msg2call.remote
}

export const createExtensionServiceWorker = (
  onInited: () => void,
  exposedFuncs: Koda.IPCExtension.MainIPCActions
): {
  worker: Worker
  service: ExtensionServiceTypes
} => {
  const worker: Worker = new Worker(path.join(__dirname, './extension-service.worker'))
  trackWorker(worker)
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<ExtensionServiceTypes>({
    exposeObj: {
      inited() {
        onInited()
      },
      ...exposedFuncs,
    },
    isSendErrorStack: true,
    timeout: 0,
    sendMessage(message) {
      subChannel.port2.postMessage(message)
    },
  })
  subChannel.port2.on('message', (message) => {
    msg2call.message(message)
  })
  worker.postMessage(subChannel.port1, [subChannel.port1])
  worker.on('exit', () => {
    msg2call.destroy()
  })
  return {
    worker,
    service: msg2call.remote,
  } as const
}

export { createProxyCallback as proxyCallback }
