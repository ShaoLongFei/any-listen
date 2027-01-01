import { hotKeyEvent } from '@koda/app/modules/hotkey'

import type { SharedHostModules } from '../modules'

const KEY_TYPES = ['local', 'global'] as const

export interface HotkeyHandlerOptions {
  getHotKeyConfig?: () => Promise<Koda.HotKey.HotKeyConfigAll> | Koda.HotKey.HotKeyConfigAll
  handleHotkeyConfigAction?: (action: Koda.HotKey.HotKeyActions) => Promise<void> | void
}

export function createExposeHotkey<TSession>(
  services: Pick<SharedHostModules, 'hotKeyData'>,
  options: HotkeyHandlerOptions = {}
) {
  const getHotKeyConfigFn = options.getHotKeyConfig ?? (() => services.hotKeyData.getHotKeyConfig())
  const handleActionFn =
    options.handleHotkeyConfigAction ??
    (async (action: Koda.HotKey.HotKeyActions) => {
      switch (action.action) {
        case 'config': {
          if (!KEY_TYPES.includes(action.data.type)) return
          const config = await services.hotKeyData.getHotKeyConfig()
          config[action.data.type].keys = action.data.config
          services.hotKeyData.saveHotKeyConfig(config)
          hotKeyEvent.config_updated(action.data)
          break
        }
        case 'enable': {
          if (!KEY_TYPES.includes(action.data.type)) return
          const config = await services.hotKeyData.getHotKeyConfig()
          config[action.data.type].enable = action.data.enable
          services.hotKeyData.saveHotKeyConfig(config)
          hotKeyEvent.enable_changed(action.data)
          break
        }
        default:
          break
      }
    })

  return {
    async getHotKey(_session: TSession) {
      return getHotKeyConfigFn()
    },
    async hotkeyConfigAction(_session: TSession, action: Koda.HotKey.HotKeyActions) {
      return handleActionFn(action)
    },
  }
}
