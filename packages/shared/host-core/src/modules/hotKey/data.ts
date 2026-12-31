import { STORE_NAMES } from '@koda/common/constants'
import { cloneData, throttle } from '@koda/common/utils'

import type { HostAdapter } from '../../adapter'

const DEFAULT_ACCOUNT_KEY = '__default__'
type HotKeyType = 'local' | 'global'

export const createHotKeyDataModule = (host: HostAdapter, defaultHotKey: Koda.HotKey.HotKeyConfigAll) => {
  const getHotKeyConfig = async (): Promise<Koda.HotKey.HotKeyConfigAll> => {
    const storeHotKey = host.stores.getStore(STORE_NAMES.HOTKEY)

    const version = storeHotKey.get<number>('version')
    let localConfig = storeHotKey.get<Koda.HotKey.HotKeyConfig>('local')
    let globalConfig = storeHotKey.get<Koda.HotKey.HotKeyConfig>('global')

    if (!globalConfig || version == null) {
      localConfig = cloneData(defaultHotKey.local)
      globalConfig = cloneData(defaultHotKey.global)

      storeHotKey.set('version', 1)
      storeHotKey.set('local', localConfig)
      storeHotKey.set('global', globalConfig)
    }

    return {
      local: localConfig!,
      global: globalConfig,
    }
  }

  const pendingConfigs = new Map<string, Koda.HotKey.HotKeyConfigAll>()
  const saveThrottles = new Map<string, () => void>()

  const saveHotKeyConfig = (config: Koda.HotKey.HotKeyConfigAll) => {
    const scope = host.getAccountId() ?? DEFAULT_ACCOUNT_KEY
    pendingConfigs.set(scope, config)
    let throttled = saveThrottles.get(scope)
    if (!throttled) {
      throttled = throttle(() => {
        const target = pendingConfigs.get(scope)
        if (!target) return
        host.runInAccountContext(scope, () => {
          const storeHotKey = host.stores.getStore(STORE_NAMES.HOTKEY)
          for (const key of Object.keys(target) as HotKeyType[]) {
            storeHotKey.set(key, target[key])
          }
        })
      })
      saveThrottles.set(scope, throttled)
    }
    throttled()
  }

  return {
    getHotKeyConfig,
    saveHotKeyConfig,
  }
}
