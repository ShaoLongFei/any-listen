import { STORE_NAMES } from '@koda/common/constants'

import defaultSetting from '@/shared/defaultSetting'
import { getStore } from '@/shared/store'

import migrateSetting from './config/migrateSetting'
import { appState } from './state'

const primitiveType = ['string', 'boolean', 'number']
const checkPrimitiveType = (val: unknown): boolean => val === null || primitiveType.includes(typeof val)
const mergeSetting = (
  originSetting: Koda.AppSetting,
  targetSetting?: Partial<Koda.AppSetting> | null
): {
  setting: Koda.AppSetting
  updatedSettingKeys: Array<keyof Koda.AppSetting>
  updatedSetting: Partial<Koda.AppSetting>
} => {
  let originSettingCopy: Koda.AppSetting = { ...originSetting }
  // const defaultVersion = targetSettingCopy.version
  const updatedSettingKeys: Array<keyof Koda.AppSetting> = []
  const updatedSetting: Partial<Koda.AppSetting> = {}

  if (targetSetting) {
    const originSettingKeys = Object.keys(originSettingCopy)
    const targetSettingKeys = Object.keys(targetSetting)

    if (originSettingKeys.length > targetSettingKeys.length) {
      for (const key of targetSettingKeys as Array<keyof Koda.AppSetting>) {
        const targetValue: unknown = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        // if (checkPrimitiveType(value)) {
        if (!isPrimitive || targetValue == originSettingCopy[key] || (originSettingCopy[key] as unknown) === undefined) continue
        updatedSettingKeys.push(key)
        // @ts-expect-error
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
        // } else {
        //   if (!isPrimitive && currentValue != undefined) handleMergeSetting(value, currentValue)
        // }
      }
    } else {
      for (const key of originSettingKeys as Array<keyof Koda.AppSetting>) {
        const targetValue: unknown = targetSetting[key]
        const isPrimitive = checkPrimitiveType(targetValue)
        // if (checkPrimitiveType(value)) {
        if (!isPrimitive || targetValue == originSettingCopy[key]) continue
        updatedSettingKeys.push(key)
        // @ts-expect-error
        updatedSetting[key] = targetValue
        // @ts-expect-error
        originSettingCopy[key] = targetValue
        // } else {
        //   if (!isPrimitive && currentValue != undefined) handleMergeSetting(value, currentValue)
        // }
      }
    }
  }

  return {
    setting: originSettingCopy,
    updatedSettingKeys,
    updatedSetting,
  }
}

export const saveSetting = (setting?: Partial<Koda.AppSetting>, isInit = false) => {
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)

  let originSetting: Koda.AppSetting
  if (isInit) {
    setting &&= migrateSetting(setting)
    originSetting = { ...defaultSetting }
  } else originSetting = appState.appSetting

  const result = mergeSetting(originSetting, setting)

  result.setting.version = defaultSetting.version

  storeConfig.override({ version: result.setting.version, setting: result.setting })
  return result
}

/**
 * 初始化设置
 */
export const initAppSetting = async () => {
  const storeConfig = getStore(STORE_NAMES.APP_SETTINGS)

  let setting = storeConfig.get('setting') as Koda.AppSetting | undefined

  // migrate setting

  // console.log(setting)
  return saveSetting(setting, true)
}
