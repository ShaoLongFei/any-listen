import { AccountKvStore, type AccountKvDbBridge, type KvStoreLike } from '@koda/app/modules/storage/accountKvStore'
import { STORE_NAMES } from '@koda/common/constants'

const DEFAULT_NAMESPACES = [
  STORE_NAMES.APP_SETTINGS,
  STORE_NAMES.DATA,
  STORE_NAMES.LIST_SCROLL_POSITION,
  STORE_NAMES.HOTKEY,
  STORE_NAMES.SOUND_EFFECT,
] as const

const stores = new Map<string, AccountKvStore>()
let activeDbBridge: AccountKvDbBridge | null = null

export const bindAccountKvDb = async (dbBridge: AccountKvDbBridge): Promise<void> => {
  activeDbBridge = dbBridge
  for (const name of DEFAULT_NAMESPACES) {
    getStore(name)
  }
  await Promise.all([...stores.values()].map((store) => store.hydrate().catch(() => {})))
}

export const flushAccountKvStores = async (): Promise<void> => {
  await Promise.all([...stores.values()].map((store) => store.flush()))
}

export const resetAccountKvStores = (): void => {
  stores.clear()
  activeDbBridge = null
}

export const getStore = (name: string, _isIgnoredError = true, _isShowErrorAlert = true): KvStoreLike => {
  const existing = stores.get(name)
  if (existing) return existing

  const store = new AccountKvStore({
    namespace: name,
    runInAccount: <T>(fn: () => Promise<T>): Promise<T> => fn(),
    getDb: () => activeDbBridge,
  })
  stores.set(name, store)
  if (activeDbBridge) {
    void store.hydrate().catch(() => {})
  }
  return store
}

export type { KvStoreLike as Store }
