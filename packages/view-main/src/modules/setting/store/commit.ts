import { settingEvent } from './event'
import { settingState } from './state'

export const initSetting = (newSetting: Koda.AppSetting) => {
  settingState.setting = { ...newSetting }
  settingEvent.inited()
  settingEvent.updated(Object.keys(newSetting) as Array<keyof Koda.AppSetting>, settingState.setting)
}

export const updateSetting = (keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>) => {
  // Replace with a new object reference so Svelte 5 `$state.raw` consumers (`useSetting`) react on incremental updates.
  settingState.setting = {
    ...settingState.setting,
    ...setting,
  }
  settingEvent.updated(keys, setting)
}
