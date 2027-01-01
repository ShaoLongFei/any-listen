import { STORE_NAMES } from '@koda/common/constants'
import {
  applyFlatSettingsPatch,
  createDefaultSettings,
  layeredToFlatSettings,
  loadLayeredSettingsFromKv,
  parseProxyPort,
  WEB_WRITABLE_SETTINGS_SECTIONS,
  type AppSettings,
  type SettingsSectionKey,
} from '@koda/domain/settings'

import { getCurrentAccountId } from '@/app/shared/accountContext'
import { getStore } from '@/app/shared/store'

import { appState } from './state'

const MAX_ACCOUNT_SETTINGS = 64
const accountLayeredSettings = new Map<string, AppSettings>()
let defaultLayeredSetting: AppSettings = createDefaultSettings('web')

const applyServerReadonlyOverlay = (flat: Koda.AppSetting): Koda.AppSetting => {
  const cfg = global.anylisten?.config
  if (!cfg) return flat
  const next: Koda.AppSetting = {
    ...flat,
    'extension.ghMirrorHosts': cfg['extension.ghMirrorHosts'].join('\n'),
  }
  if (cfg.httpProxy) {
    const [host, rawPort] = cfg.httpProxy.split(':')
    next['network.proxy.enable'] = true
    next['network.proxy.host'] = host
    next['network.proxy.port'] = parseProxyPort(rawPort) ?? 80
  } else {
    next['network.proxy.enable'] = false
    next['network.proxy.host'] = ''
    next['network.proxy.port'] = null
  }
  return next
}

const cacheAccountSetting = (accountId: string, setting: AppSettings) => {
  accountLayeredSettings.delete(accountId)
  accountLayeredSettings.set(accountId, setting)
  while (accountLayeredSettings.size > MAX_ACCOUNT_SETTINGS) {
    const oldest = accountLayeredSettings.keys().next().value
    if (!oldest) break
    accountLayeredSettings.delete(oldest)
  }
}

const persistWebSections = (sections: readonly SettingsSectionKey[], settings: AppSettings): void => {
  if (sections.length === 0) return
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  for (const section of sections) {
    if (!WEB_WRITABLE_SETTINGS_SECTIONS.includes(section)) continue
    const value = settings[section]
    if (value !== undefined) {
      storeConfig.set(section, value)
    }
  }
}

const getCurrentLayeredSetting = (): AppSettings => {
  const accountId = getCurrentAccountId()
  if (!accountId) return defaultLayeredSetting
  const cached = accountLayeredSettings.get(accountId)
  if (cached) {
    cacheAccountSetting(accountId, cached)
    return cached
  }
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  const rawKv = storeConfig.getAll<Record<string, unknown>>()
  const loaded = loadLayeredSettingsFromKv(rawKv, 'web')
  if (loaded.missingSections.length > 0) {
    persistWebSections(loaded.missingSections, loaded.settings)
  }
  cacheAccountSetting(accountId, loaded.settings)
  return loaded.settings
}

export const getCurrentStoredSetting = (): Koda.AppSetting => {
  const layered = getCurrentLayeredSetting()
  return applyServerReadonlyOverlay(layeredToFlatSettings(layered))
}

export const saveSetting = (setting?: Partial<Koda.AppSetting>, isInit = false) => {
  const accountId = getCurrentAccountId()
  const base = isInit ? createDefaultSettings('web') : getCurrentLayeredSetting()
  const result = applyFlatSettingsPatch(base, setting, {
    hostKind: 'web',
    enforceWebWhitelist: true,
  })
  if (accountId) {
    cacheAccountSetting(accountId, result.settings)
  } else {
    defaultLayeredSetting = result.settings
  }
  persistWebSections(result.changedSections, result.settings)
  return {
    setting: applyServerReadonlyOverlay(result.flat),
    updatedSettingKeys: result.updatedKeys,
    updatedSetting: result.updatedFlat,
    blockedKeys: result.blockedKeys,
  }
}

export const clearCachedAccountSettings = (): void => {
  accountLayeredSettings.clear()
  defaultLayeredSetting = createDefaultSettings('web')
}

/**
 * 初始化设置：从 account_kv(namespace='settings') 按 Web 可写域段加载。
 */
export const initAppSetting = async () => {
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  const rawKv = storeConfig.getAll<Record<string, unknown>>()
  const loaded = loadLayeredSettingsFromKv(rawKv, 'web')
  defaultLayeredSetting = loaded.settings
  if (loaded.missingSections.length > 0) {
    persistWebSections(loaded.missingSections, defaultLayeredSetting)
  }
  const flat = applyServerReadonlyOverlay(layeredToFlatSettings(defaultLayeredSetting))
  appState.appSetting = flat
  return {
    setting: flat,
    updatedSettingKeys: [] as Array<keyof Koda.AppSetting>,
    updatedSetting: {} as Partial<Koda.AppSetting>,
  }
}
