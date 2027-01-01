import { createRendererCall } from '@/shared/ipc/main'
import { IPC_NAMES } from '@/shared/ipc/names'

import { createExposeApp } from './app'

// export type ExposeFunctions = Omit<
//   Koda.IPC_Lyric.ServerIPCActions<Electron.IpcRendererEvent>,
//   'showDesktopLyric' | 'hideDesktopLyric'
// >
export type ExposeFunctions = Koda.IPC_Lyric.ServerIPCActions<Electron.IpcRendererEvent>

let isInitialized = false
let ipc: Koda.IPC_Lyric.ClientIPC | undefined

const _ipc = new Proxy(
  {},
  {
    get(_target, property) {
      if (property === 'then') return undefined
      if (!ipc) {
        return () => Promise.resolve(undefined)
      }
      return ipc[property as keyof Koda.IPC_Lyric.ClientIPC]
    },
  }
) as Koda.IPC_Lyric.ClientIPC

export const init = (sendEvent: (channelName: string, data: unknown) => void) => {
  if (isInitialized) return
  isInitialized = true

  const exposeObj: ExposeFunctions = {
    ...createExposeApp(_ipc),
  }

  const rendererCallUtil = createRendererCall<Koda.IPC_Lyric.ClientIPC>(IPC_NAMES.VIEW_LYRIC, exposeObj, sendEvent)

  ipc = rendererCallUtil.remote
}

export { _ipc as rendererIPC }
