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

const stores = new Map<string, Store>()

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
  if (stores.has(storeKey)) return stores.get(storeKey)!

  const storeDir = isAccountStore ? path.join(appState.dataPath, 'accounts', accountId) : appState.dataPath
  fs.mkdirSync(storeDir, { recursive: true })

  let store: Store
  const storePath = path.join(storeDir, `${name}.json`)
  try {
    stores.set(storeKey, (store = new Store(storePath, false)))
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

    stores.set(storeKey, (store = new Store(storePath, true)))
  }
  return store
}

export type { Store }
