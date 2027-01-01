import { AccountKvStore, type AccountKvDbBridge, type KvStoreLike } from '@koda/app/modules/storage/accountKvStore'
import { STORE_NAMES } from '@koda/common/constants'

import { getCurrentAccountId, runWithAccountContext, sanitizeAccountId } from './accountContext'

/**
 * All user-owned KV namespaces isolated strictly per `accountId` in `app.db` (`account_kv`).
 * Includes `SOUND_EFFECT` to prevent cross-account EQ/convolution preset leakage on Web.
 */
export const ACCOUNT_STORES = new Set<string>([
  STORE_NAMES.APP_SETTINGS,
  STORE_NAMES.DATA,
  STORE_NAMES.LIST_SCROLL_POSITION,
  STORE_NAMES.HOTKEY,
  STORE_NAMES.SOUND_EFFECT,
])

const MAX_ACCOUNT_STORE_ENTRIES = 256
const stores = new Map<string, AccountKvStore>()
const inFlightAccountHydrations = new Map<string, Promise<void>>()
let activeDbBridge: AccountKvDbBridge | null = null

const setStoreEntry = (key: string, store: AccountKvStore, isAccountStore: boolean) => {
  stores.delete(key)
  stores.set(key, store)
  if (!isAccountStore) return
  let accountEntries = 0
  for (const k of stores.keys()) if (k.includes(':')) accountEntries++
  if (accountEntries <= MAX_ACCOUNT_STORE_ENTRIES) return
  for (const [k, entry] of stores.entries()) {
    if (!k.includes(':') || k === key) continue
    // Never evict a store while hydration or a write is in flight.
    if (entry.isBusy()) continue
    stores.delete(k)
    if (--accountEntries <= MAX_ACCOUNT_STORE_ENTRIES) break
  }
}

export const bindAccountKvDb = async (dbBridge: AccountKvDbBridge): Promise<void> => {
  activeDbBridge = dbBridge
  // Pre-create and hydrate default/global namespaces before initAppSettings() runs.
  for (const name of ACCOUNT_STORES) {
    if (!stores.has(name)) {
      const store = new AccountKvStore({
        namespace: name,
        runInAccount: <T>(fn: () => Promise<T>): Promise<T> => fn(),
        getDb: () => activeDbBridge,
      })
      stores.set(name, store)
    }
  }
  await Promise.all([...stores.values()].map((store) => store.hydrate().catch(() => {})))
}

export const isAccountStoresHydrated = (accountId: string): boolean => {
  if (!activeDbBridge) return true
  const safeId = sanitizeAccountId(accountId)
  for (const name of ACCOUNT_STORES) {
    const key = safeId ? `${safeId}:${name}` : name
    const store = stores.get(key)
    if (!store || !store.isHydrated()) return false
  }
  return true
}

export const ensureAccountStoresHydrated = async (accountId: string): Promise<void> => {
  if (!activeDbBridge) return
  const safeId = sanitizeAccountId(accountId)
  if (!safeId) {
    await Promise.all(
      [...ACCOUNT_STORES].map((name) => {
        const store = getStore(name) as AccountKvStore
        return store.hydrate().catch(() => {})
      })
    )
    return
  }
  if (isAccountStoresHydrated(safeId)) {
    // Refresh LRU order for active account stores.
    for (const name of ACCOUNT_STORES) {
      const key = `${safeId}:${name}`
      const store = stores.get(key)
      if (store) {
        stores.delete(key)
        stores.set(key, store)
      }
    }
    return
  }

  const existing = inFlightAccountHydrations.get(safeId)
  if (existing) return existing

  const promise = runWithAccountContext(safeId, async () => {
    await Promise.all(
      [...ACCOUNT_STORES].map((name) => {
        const store = getStore(name) as AccountKvStore
        return store.hydrate().catch(() => {})
      })
    )
  }).finally(() => {
    inFlightAccountHydrations.delete(safeId)
  })
  inFlightAccountHydrations.set(safeId, promise)
  return promise
}

export const hydrateAccountStores = ensureAccountStoresHydrated

export const flushAccountKvStores = async (): Promise<void> => {
  await Promise.all([...stores.values()].map((store) => store.flush()))
}

export const resetAccountKvStores = (): void => {
  stores.clear()
  inFlightAccountHydrations.clear()
  activeDbBridge = null
}

export const getStore = (name: string, _isIgnoredError = true, _isShowErrorAlert = true): KvStoreLike => {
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

  const boundAccountId = isAccountStore ? accountId : null
  const store = new AccountKvStore({
    namespace: name,
    runInAccount: async <T>(fn: () => Promise<T>): Promise<T> => {
      if (boundAccountId) {
        return runWithAccountContext(boundAccountId, fn)
      }
      return fn()
    },
    getDb: () => activeDbBridge,
  })
  setStoreEntry(storeKey, store, isAccountStore)
  if (activeDbBridge) {
    void store.hydrate().catch(() => {})
  }
  return store
}

export type { KvStoreLike as Store }
