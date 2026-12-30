import { createSharedMainHandlers } from '@any-listen/host-core/handlers'

import { desktopHostAdapter } from '@/hostAdapter'
import { handleHotkeyConfigAction } from '@/modules/hotKey'
import { createRendererCall } from '@/shared/ipc/main'
import { IPC_NAMES } from '@/shared/ipc/names'
import { sharedHostModules } from '@/sharedHostModules'

import { createExposeApp } from './app'
import { createExposeHotkey } from './hotKey'

export type ExposeFunctions = Omit<
  AnyListen.IPC.ServerIPCActions<Electron.IpcMainEvent>,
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
let ipc: AnyListen.IPC.ClientIPC | undefined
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

  const rendererCallUtil = createRendererCall<AnyListen.IPC.ClientIPC>(IPC_NAMES.VIEW_MAIN, exposeObj, sendEvent)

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
      return ipc[property as keyof AnyListen.IPC.ClientIPC]
    },
  }
) as AnyListen.IPC.ClientIPC

export { _ipc as rendererIPC }
