import { STORE_NAMES } from '@any-listen/common/constants'

import defaultSetting from '@/app/shared/defaultSetting'
import { getCurrentAccountId } from '@/app/shared/accountContext'
import { getStore } from '@/app/shared/store'

import { migrateSetting } from './config/migrateSetting'
import { appState } from './state'

const MAX_ACCOUNT_SETTINGS = 64
const accountSettings = new Map<string, AnyListen.AppSetting>()

const cacheAccountSetting = (accountId: string, setting: AnyListen.AppSetting) => {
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
  originSetting: AnyListen.AppSetting,
  targetSetting?: Partial<AnyListen.AppSetting> | null
): {
  setting: AnyListen.AppSetting
  updatedSettingKeys: Array<keyof AnyListen.AppSetting>
  updatedSetting: Partial<AnyListen.AppSetting>
} => {
  let originSettingCopy: AnyListen.AppSetting = { ...originSetting }
  const updatedSettingKeys: Array<keyof AnyListen.AppSetting> = []
  const updatedSetting: Partial<AnyListen.AppSetting> = {}

  if (targetSetting) {
    const originSettingKeys = Object.keys(originSettingCopy)
    const targetSettingKeys = Object.keys(targetSetting)

    if (originSettingKeys.length > targetSettingKeys.length) {
      for (const key of targetSettingKeys as Array<keyof AnyListen.AppSetting>) {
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
      for (const key of originSettingKeys as Array<keyof AnyListen.AppSetting>) {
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

export const getCurrentStoredSetting = (): AnyListen.AppSetting => {
  const accountId = getCurrentAccountId()
  if (!accountId) return appState.appSetting
  const cached = accountSettings.get(accountId)
  if (cached) {
    cacheAccountSetting(accountId, cached)
    return cached
  }
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)
  const stored = storeConfig.get('setting') as AnyListen.AppSetting | undefined
  const migrated = stored ? migrateSetting(stored) : undefined
  const result = mergeSetting({ ...defaultSetting }, migrated)
  result.setting.version = defaultSetting.version
  if (!stored || result.updatedSettingKeys.length) {
    storeConfig.override({ version: result.setting.version, setting: result.setting })
  }
  cacheAccountSetting(accountId, result.setting)
  return result.setting
}

export const saveSetting = (setting?: Partial<AnyListen.AppSetting>, isInit = false) => {
  const accountId = getCurrentAccountId()
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)

  let originSetting: AnyListen.AppSetting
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

  let setting = storeConfig.get('setting') as AnyListen.AppSetting | undefined

  return saveSetting(setting, true)
}
