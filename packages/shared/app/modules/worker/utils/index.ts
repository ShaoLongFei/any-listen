import path from 'node:path'
import { Worker } from 'node:worker_threads'

import { createMessage2Call, createProxyCallback } from 'message2call'

// import dbService from '../dbService/index'

export declare type DBSeriveTypes = WarpPromiseRecord<AnyListen.WorkerDBSeriveListTypes>
export declare type UtilSeriveTypes = WarpPromiseRecord<AnyListen.WorkerUtilSeriveTypes>
export declare type ExtensionSeriveTypes = WarpPromiseRecord<AnyListen.WorkerExtensionSeriveTypes>

let dbAccountResolver: (() => string | undefined) | null = null
const ACCOUNT_BYPASS_METHODS = new Set<string | symbol>(['init', 'backupDB', 'setBackupPath', '__withAccount', 'then'])

export const setDBAccountResolver = (resolver: (() => string | undefined) | null) => {
  dbAccountResolver = resolver
}

export const createDBServiceWorker = (onInited: () => void): DBSeriveTypes => {
  const worker: Worker = new Worker(path.join(__dirname, './db-service.worker'))
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<DBSeriveTypes>({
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
  worker.on('exit', () => {
    msg2call.destroy()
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
  exposedFuncs: Omit<AnyListen.WorkerUtilSeriveExposedTypes, 'inited'>
): UtilSeriveTypes => {
  const worker: Worker = new Worker(path.join(__dirname, './util-service.worker'))
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<UtilSeriveTypes>({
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

export const createExtensionServiceWorker = (
  onInited: () => void,
  exposedFuncs: AnyListen.IPCExtension.MainIPCActions
): {
  worker: Worker
  service: ExtensionSeriveTypes
} => {
  const worker: Worker = new Worker(path.join(__dirname, './extension-service.worker'))
  const subChannel = new MessageChannel()

  const msg2call = createMessage2Call<ExtensionSeriveTypes>({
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
