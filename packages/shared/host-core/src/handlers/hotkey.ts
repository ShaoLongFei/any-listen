import { hotKeyEvent } from '@any-listen/app/modules/hotkey'

import type { SharedHostModules } from '../modules'

const KEY_TYPES = ['local', 'global'] as const

export interface HotkeyHandlerOptions {
  getHotKeyConfig?: () => Promise<AnyListen.HotKey.HotKeyConfigAll> | AnyListen.HotKey.HotKeyConfigAll
  handleHotkeyConfigAction?: (action: AnyListen.HotKey.HotKeyActions) => Promise<void> | void
}

export function createExposeHotkey<TSession>(
  services: Pick<SharedHostModules, 'hotKeyData'>,
  options: HotkeyHandlerOptions = {}
) {
  const getHotKeyConfigFn = options.getHotKeyConfig ?? (() => services.hotKeyData.getHotKeyConfig())
  const handleActionFn =
    options.handleHotkeyConfigAction ??
    (async (action: AnyListen.HotKey.HotKeyActions) => {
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
          hotKeyEvent.enable_chenged(action.data)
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
    async hotkeyConfigAction(_session: TSession, action: AnyListen.HotKey.HotKeyActions) {
      return handleActionFn(action)
    },
  }
}
