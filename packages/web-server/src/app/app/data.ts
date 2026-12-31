import { STORE_NAMES } from '@koda/common/constants'

import defaultSetting from '@/app/shared/defaultSetting'
import { getCurrentAccountId } from '@/app/shared/accountContext'
import { getStore } from '@/app/shared/store'

import { migrateSetting } from './config/migrateSetting'
import { appState } from './state'

const MAX_ACCOUNT_SETTINGS = 64
const accountSettings = new Map<string, Koda.AppSetting>()

const cacheAccountSetting = (accountId: string, setting: Koda.AppSetting) => {
  accountSettings.delete(accountId)
  accountSettings.set(accountId, setting)
  while (accountSettings.size > MAX_ACCOUNT_SETTINGS) {
    const oldest = accountSettings.keys().next().value
    if (!oldest) break
    accountSettings.delete(oldest)
  }
}

const primitiveType = ['string', 'boolean', 'number']
const checkPrimitiveType = (val: unknown): boolean => val === null || primitiveType.includes(typeof val)
export const mergeSetting = (
  originSetting: Koda.AppSetting,
  targetSetting?: Partial<Koda.AppSetting> | null
): {
  setting: Koda.AppSetting
  updatedSettingKeys: Array<keyof Koda.AppSetting>
  updatedSetting: Partial<Koda.AppSetting>
} => {
  let originSettingCopy: Koda.AppSetting = { ...originSetting }
  const updatedSettingKeys: Array<keyof Koda.AppSetting> = []
  const updatedSetting: Partial<Koda.AppSetting> = {}

  if (targetSetting) {
    const originSettingKeys = Object.keys(originSettingCopy)
    const targetSettingKeys = Object.keys(targetSetting)

    if (originSettingKeys.length > targetSettingKeys.length) {
      for (const key of targetSettingKeys as Array<keyof Koda.AppSetting>) {
        const targetValue: unknown = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        if (!isPrimitive || targetValue == originSettingCopy[key] || (originSettingCopy[key] as unknown) === undefined) continue
        updatedSettingKeys.push(key)
        // @ts-expect-error
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
      }
    } else {
      for (const key of originSettingKeys as Array<keyof Koda.AppSetting>) {
        const targetValue: unknown = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        if (!isPrimitive || targetValue == originSettingCopy[key]) continue
        updatedSettingKeys.push(key)
        // @ts-expect-error
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
      }
    }
  }

  return {
    setting: originSettingCopy,
    updatedSettingKeys,
    updatedSetting,
  }
}

export const getCurrentStoredSetting = (): Koda.AppSetting => {
  const accountId = getCurrentAccountId()
  if (!accountId) return appState.appSetting
  const cached = accountSettings.get(accountId)
  if (cached) {
    cacheAccountSetting(accountId, cached)
    return cached
  }
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  const stored = storeConfig.get('setting') as Koda.AppSetting | undefined
  const migrated = stored ? migrateSetting(stored) : undefined
  const result = mergeSetting({ ...defaultSetting }, migrated)
  result.setting.version = defaultSetting.version
  if (!stored || result.updatedSettingKeys.length) {
    storeConfig.override({ version: result.setting.version, setting: result.setting })
  }
  cacheAccountSetting(accountId, result.setting)
  return result.setting
}

export const saveSetting = (setting?: Partial<Koda.AppSetting>, isInit = false) => {
  const accountId = getCurrentAccountId()
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)

  let originSetting: Koda.AppSetting
  if (isInit) {
    setting &&= migrateSetting(setting)
    originSetting = { ...defaultSetting }
  } else {
    originSetting = accountId ? getCurrentStoredSetting() : appState.appSetting
  }

  const result = mergeSetting(originSetting, setting)

  result.setting.version = defaultSetting.version

  storeConfig.override({ version: result.setting.version, setting: result.setting })
  if (accountId) cacheAccountSetting(accountId, result.setting)
  return result
}

/**
 * 初始化设置
 */
export const initAppSetting = async () => {
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)

  let setting = storeConfig.get('setting') as Koda.AppSetting | undefined

  return saveSetting(setting, true)
}
