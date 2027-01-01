import { settingEvent } from './store/event'
import { settingState } from './store/state'

export const useSetting = () => {
  let val = $state.raw<Koda.AppSetting>(settingState.setting)

  $effect(() => {
    val = settingState.setting
    const unsub = settingEvent.on('updated', () => {
      val = { ...settingState.setting }
    })
    return unsub
  })

  return {
    get val() {
      return val
    },
  }
}

export const useSettingValue = <T extends keyof Koda.AppSetting>(key: T) => {
  let val = $state.raw<Koda.AppSetting[T]>(settingState.setting[key])

  $effect(() => {
    val = settingState.setting[key]
    const unsub = settingEvent.on('updated', (keys) => {
      if (!keys.includes(key)) return
      val = settingState.setting[key]
    })
    return unsub
  })

  return {
    get val() {
      return val
    },
  }
}
