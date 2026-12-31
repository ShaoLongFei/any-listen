import { joinPath } from '@koda/nodejs'
import Store from '@koda/nodejs/Store'

import { extensionEvent } from '../event'

const stores = new Map<string, Store>()

const getStore = (extension: Koda.Extension.Extension) => {
  let store = stores.get(extension.id)
  if (store) return store
  try {
    store = new Store(joinPath(extension.dataDirectory, 'configuration.json'), false, true)
  } catch (err) {
    extensionEvent.error(`init config store error: ${(err as Error).stack ?? (err as Error).message}`)
    store = new Store(joinPath(extension.dataDirectory, 'configuration.json'), true, true)
  }
  stores.set(extension.id, store)
  return store
}

export const getConfig = async (extension: Koda.Extension.Extension) => {
  const store = getStore(extension)
  return store.getAll<Record<string, unknown>>()
}

export const saveConfig = async (extension: Koda.Extension.Extension, config: Record<string, unknown>) => {
  const store = getStore(extension)
  store.override(config)
}

export const unloadConfig = async (extension: Koda.Extension.Extension) => {
  stores.delete(extension.id)
}
