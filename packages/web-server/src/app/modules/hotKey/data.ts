import { getCurrentAccountScope, runInAccountScope } from '@any-listen/app/common/accountScope'
import { STORE_NAMES } from '@any-listen/common/constants'

import { getStore } from '@/app/shared/store'
import { cloneData, throttle } from '@/app/shared/utils'

import defaultHotKey from './config/defaultHotKey'

/**
 * 获取快捷键设置
 */
export const getHotKeyConfig = async (): Promise<AnyListen.HotKey.HotKeyConfigAll> => {
  const storeHotKey = getStore(STORE_NAMES.HOTKEY)

  const version = storeHotKey.get<number>('version')
  let localConfig = storeHotKey.get<AnyListen.HotKey.HotKeyConfig>('local')
  let globalConfig = storeHotKey.get<AnyListen.HotKey.HotKeyConfig>('global')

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

type HotKeyType = 'local' | 'global'

const pendingConfigs = new Map<string, AnyListen.HotKey.HotKeyConfigAll>()
const saveThrottles = new Map<string, () => void>()

export const saveHotKeyConfig = (config: AnyListen.HotKey.HotKeyConfigAll) => {
  const scope = getCurrentAccountScope()
  pendingConfigs.set(scope, config)
  let throttled = saveThrottles.get(scope)
  if (!throttled) {
    throttled = throttle(() => {
      const target = pendingConfigs.get(scope)
      if (!target) return
      runInAccountScope(scope, () => {
        for (const key of Object.keys(target) as HotKeyType[]) {
          getStore(STORE_NAMES.HOTKEY).set(key, target[key])
        }
      })
    })
    saveThrottles.set(scope, throttled)
  }
  throttled()
}
