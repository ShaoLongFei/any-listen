import { createSharedMainHandlers } from '@koda/host-core/handlers'

import { desktopHostAdapter } from '@/hostAdapter'
import { handleHotkeyConfigAction } from '@/modules/hotKey'
import { createRendererCall } from '@/shared/ipc/main'
import { IPC_NAMES } from '@/shared/ipc/names'
import { sharedHostModules } from '@/sharedHostModules'

import { createExposeApp } from './app'
import { createExposeHotkey } from './hotKey'

export type ExposeFunctions = Omit<
  Koda.IPC.ServerIPCActions<Electron.IpcMainEvent>,
  | 'fileSystemAction'
  | 'getLoginDevices'
  | 'removeLoginDevice'
  | 'logout'
  | 'messageBoxConfirm'
  | 'setSystemThemeMode'
  | 'showDesktopLyric'
  | 'hideDesktopLyric'
>

let isInitialized = false
let ipc: Koda.IPC.ClientIPC | undefined
export const init = (sendEvent: (channelName: string, data: unknown) => void) => {
  if (isInitialized) return
  isInitialized = true

  const exposeObj: ExposeFunctions = {
    ...createSharedMainHandlers(desktopHostAdapter, sharedHostModules, {
      hotkey: {
        handleHotkeyConfigAction,
      },
    }),
    ...createExposeApp(),
    ...createExposeHotkey(),
  }

  const rendererCallUtil = createRendererCall<Koda.IPC.ClientIPC>(IPC_NAMES.VIEW_MAIN, exposeObj, sendEvent)

  ipc = rendererCallUtil.remote
}

const _ipc = new Proxy(
  {},
  {
    get(_target, property) {
      if (property === 'then') return undefined
      if (!ipc) {
        return () => Promise.resolve(undefined)
      }
      return ipc[property as keyof Koda.IPC.ClientIPC]
    },
  }
) as Koda.IPC.ClientIPC

export { _ipc as rendererIPC }
