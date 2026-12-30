import { STORE_NAMES } from '@any-listen/common/constants'
import { throttle } from '@any-listen/common/utils'

import type { HostAdapter } from '../../adapter'

const DEFAULT_ACCOUNT_KEY = '__default__'
type HotKeyType = 'local' | 'global'

const cloneValue = <T>(data: T): T => {
  if (data === undefined) return data
  return typeof structuredClone === 'function' ? structuredClone(data) : (JSON.parse(JSON.stringify(data)) as T)
}

export const createHotKeyDataModule = (host: HostAdapter, defaultHotKey: AnyListen.HotKey.HotKeyConfigAll) => {
  const getHotKeyConfig = async (): Promise<AnyListen.HotKey.HotKeyConfigAll> => {
    const storeHotKey = host.stores.getStore(STORE_NAMES.HOTKEY)

    const version = storeHotKey.get<number>('version')
    let localConfig = storeHotKey.get<AnyListen.HotKey.HotKeyConfig>('local')
    let globalConfig = storeHotKey.get<AnyListen.HotKey.HotKeyConfig>('global')

    if (!globalConfig || version == null) {
      localConfig = cloneValue(defaultHotKey.local)
      globalConfig = cloneValue(defaultHotKey.global)

      storeHotKey.set('version', 1)
      storeHotKey.set('local', localConfig)
      storeHotKey.set('global', globalConfig)
    }

    return {
      local: localConfig!,
      global: globalConfig,
    }
  }

  const pendingConfigs = new Map<string, AnyListen.HotKey.HotKeyConfigAll>()
  const saveThrottles = new Map<string, () => void>()

  const saveHotKeyConfig = (config: AnyListen.HotKey.HotKeyConfigAll) => {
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
