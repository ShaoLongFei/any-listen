import { ipcMain } from 'electron'

import {
  createIpcMainBridge,
  type CreateIpcMainBridgeOptions,
  type IpcExposeHandlers,
  type IpcMainLike,
} from './bridge'

export { createIpcMainBridge, type CreateIpcMainBridgeOptions, type IpcExposeHandlers, type IpcMainLike }

export const createRendererCall = <T>(
  namespace: string,
  exposeObj: IpcExposeHandlers,
  sendEvent: (channelName: string, data: unknown) => void
) => {
  return createIpcMainBridge<T, Electron.IpcMainEvent>(namespace, exposeObj, sendEvent, {
    ipc: ipcMain as unknown as IpcMainLike<Electron.IpcMainEvent>,
    onInvalidPayload(reason) {
      console.error(`[desktop-ipc] rejected invalid IPC payload on ${namespace}:`, reason)
    },
  })
}
