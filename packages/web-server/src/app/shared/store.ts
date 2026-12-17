import fs from 'node:fs'
import path from 'node:path'

import { STORE_NAMES } from '@any-listen/common/constants'
import Store from '@any-listen/nodejs/Store'

import { appState } from '@/app/app'
import { log } from '@/app/shared/log'

import { getCurrentAccountId } from './accountContext'

const ACCOUNT_STORES = new Set<string>([
  STORE_NAMES.APP_SETTINGS,
  STORE_NAMES.DATA,
  STORE_NAMES.LIST_SCROLL_POSITION,
  STORE_NAMES.HOTKEY,
])

const MAX_ACCOUNT_STORE_ENTRIES = 256
const stores = new Map<string, Store>()

const setStoreEntry = (key: string, store: Store, isAccountStore: boolean) => {
  stores.delete(key)
  stores.set(key, store)
  if (!isAccountStore) return
  let accountEntries = 0
  for (const k of stores.keys()) if (k.includes(':')) accountEntries++
  if (accountEntries <= MAX_ACCOUNT_STORE_ENTRIES) return
  for (const k of stores.keys()) {
    if (!k.includes(':')) continue
    stores.delete(k)
    if (--accountEntries <= MAX_ACCOUNT_STORE_ENTRIES) break
  }
}

/**
 * 获取 Store 对象
 * @param name store 名
 * @param isIgnoredError 是否忽略错误
 * @param isShowErrorAlert=true 是否显示错误弹窗
 * @returns Store
 */
export const getStore = (name: string, isIgnoredError = true, isShowErrorAlert = true): Store => {
  const accountId = getCurrentAccountId()
  const isAccountStore = accountId != null && ACCOUNT_STORES.has(name)
  const storeKey = isAccountStore ? `${accountId}:${name}` : name
  const cached = stores.get(storeKey)
  if (cached) {
    if (isAccountStore) {
      stores.delete(storeKey)
      stores.set(storeKey, cached)
    }
    return cached
  }

  const storeDir = isAccountStore ? path.join(appState.dataPath, 'accounts', accountId) : appState.dataPath
  fs.mkdirSync(storeDir, { recursive: true })

  let store: Store
  const storePath = path.join(storeDir, `${name}.json`)
  try {
    setStoreEntry(storeKey, (store = new Store(storePath, false)), isAccountStore)
  } catch (err) {
    const error = err as Error
    log.error(error)

    if (!isIgnoredError) throw error

    const backupPath = `${storePath}.bak`
    fs.renameSync(storePath, backupPath)
    if (isShowErrorAlert) {
      log.warn(`${name} data load error`)
      log.warn(
        `We have helped you back up the old ${name} file to: ${backupPath}\nYou can try to repair and restore it manually\n\nError detail: ${error.message}`
      )
    }

    setStoreEntry(storeKey, (store = new Store(storePath, true)), isAccountStore)
  }
  return store
}

export type { Store }
