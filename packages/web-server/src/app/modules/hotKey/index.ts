import { hotKeyState, hotKeyEvent } from '@any-listen/app/modules/hotkey'

import { getHotKeyConfig as getStoredHotKeyConfig, saveHotKeyConfig } from './data'

const initHotKeyState = async () => {
  const config = await getStoredHotKeyConfig()
  hotKeyState.config.local = config.local
  hotKeyState.config.global = config.global
}

export const initHotKey = async () => {
  await initHotKeyState()
}

export const getHotKeyConfig = async (): Promise<AnyListen.HotKey.HotKeyConfigAll> => {
  return getStoredHotKeyConfig()
}

const keyTypes = ['local', 'global'] as const
export const handleHotkeyConfigAction = async (action: AnyListen.HotKey.HotKeyActions) => {
  switch (action.action) {
    case 'config': {
      if (!keyTypes.includes(action.data.type)) return
      const config = await getStoredHotKeyConfig()
      config[action.data.type].keys = action.data.config
      saveHotKeyConfig(config)
      hotKeyEvent.config_updated(action.data)
      break
    }
    case 'enable': {
      if (!keyTypes.includes(action.data.type)) return
      const config = await getStoredHotKeyConfig()
      config[action.data.type].enable = action.data.enable
      saveHotKeyConfig(config)
      hotKeyEvent.enable_chenged(action.data)
      break
    }
    default:
      break
  }
}

export { hotKeyState, hotKeyEvent }
export { getHotkeyStatus } from '@any-listen/app/modules/hotkey'
