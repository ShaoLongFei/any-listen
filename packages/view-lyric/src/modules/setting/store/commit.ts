import { settingEvent } from './event'
import { settingState } from './state'

export const initSetting = (newSetting: Koda.AppSetting) => {
  settingState.setting = newSetting
  settingEvent.inited()
  settingEvent.updated(Object.keys(newSetting) as Array<keyof Koda.AppSetting>, newSetting)
}

const mergeSetting = (newSetting: Partial<Koda.AppSetting>) => {
  for (const [key, value] of Object.entries(newSetting)) {
    // @ts-expect-error
    settingState.setting[key] = value
  }
}
export const updateSetting = (keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>) => {
  mergeSetting(setting)
  settingEvent.updated(keys, setting)
}
