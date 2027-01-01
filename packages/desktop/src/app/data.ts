import { STORE_NAMES } from '@koda/common/constants'
import {
  applyFlatSettingsPatch,
  createDefaultSettings,
  layeredToFlatSettings,
  loadLayeredSettingsFromKv,
  type AppSettings,
  type OsPlatform,
  type SettingsSectionKey,
} from '@koda/domain/settings'

import { getStore } from '@/shared/store'

import { appState } from './state'

const detectDesktopOsPlatform = (): OsPlatform => {
  if (import.meta.env?.VITE_IS_WINDOWS || process.platform === 'win32') return 'windows'
  if (import.meta.env?.VITE_IS_MAC || process.platform === 'darwin') return 'mac'
  return 'linux'
}

const osPlatform = detectDesktopOsPlatform()
let layeredSetting: AppSettings = createDefaultSettings('desktop', { osPlatform })

const persistSections = (
  sections: readonly SettingsSectionKey[],
  settings: AppSettings
): void => {
  if (sections.length === 0) return
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  for (const section of sections) {
    const value = settings[section]
    if (value !== undefined) {
      storeConfig.set(section, value)
    }
  }
}

export const getLayeredSetting = (): AppSettings => layeredSetting

export const saveSetting = (setting?: Partial<Koda.AppSetting>, isInit = false) => {
  const base = isInit ? createDefaultSettings('desktop', { osPlatform }) : layeredSetting
  const result = applyFlatSettingsPatch(base, setting, {
    hostKind: 'desktop',
    osPlatform,
    enforceWebWhitelist: false,
  })
  layeredSetting = result.settings
  persistSections(result.changedSections, layeredSetting)
  return {
    setting: result.flat,
    updatedSettingKeys: result.updatedKeys,
    updatedSetting: result.updatedFlat,
  }
}

/**
 * 初始化设置：按领域段从 account_kv(namespace='settings') 加载并补全缺失段。
 */
export const initAppSetting = async () => {
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  const rawKv = storeConfig.getAll<Record<string, unknown>>()
  const loaded = loadLayeredSettingsFromKv(rawKv, 'desktop', { osPlatform })
  layeredSetting = loaded.settings
  if (loaded.missingSections.length > 0) {
    persistSections(loaded.missingSections, layeredSetting)
  }
  const flat = layeredToFlatSettings(layeredSetting, { osPlatform })
  appState.appSetting = flat
  return {
    setting: flat,
    updatedSettingKeys: [] as Array<keyof Koda.AppSetting>,
    updatedSetting: {} as Partial<Koda.AppSetting>,
  }
}
