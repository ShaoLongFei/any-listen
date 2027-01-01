import {
  createSharedPreloadClient,
  createSharedPreloadExpose,
  type PreloadExtensionChannel,
} from '@koda/host-core/preload'

import { createIPC } from '@/preload/ipc'
import type { IPCSocket } from '@/preload/ws'

import { createClientDesktopLyric } from './desktopLyric'

console.log('preload win main')

export type ExposeFunctions = Koda.IPC.ClientIPCActions<IPCSocket>
export type ExposeServerFunctions = Koda.IPC.WebPreloadRpc
export type ClientCall = Koda.IPC.ClientIPC

let host = `${location.origin}${location.pathname}`
if (import.meta.env.DEV) host = 'http://localhost:9500'

const connectIPCService: Koda.IPC.ConnectIPCService = ({
  onConnected,
  onDisconnected,
  onFailed,
  onLogout,
  pwd,
  clientCall,
}) => {
  const exposeObj: ExposeFunctions = createSharedPreloadExpose(clientCall)
  createIPC({
    exposeObj,
    host,
    authCode: pwd,
    winType: 'main',
    onDisconnected,
    onFailed,
    onLogout,
    onConnected(ipcSocket) {
      const ipc: ExposeServerFunctions = {
        ...createSharedPreloadClient({
          remote: ipcSocket.remote,
          queuePlayer: ipcSocket.remoteQueuePlayer,
          queueList: ipcSocket.remoteQueueList,
          queueDislike: ipcSocket.remoteQueueDislike,
          queueDownload: ipcSocket.remoteQueueDownload,
          extension: ipcSocket.remoteExtension as PreloadExtensionChannel,
        }),
        async setSystemThemeMode(isDark) {
          return ipcSocket.remote.setSystemThemeMode(isDark)
        },
        async closeWindow(isForce) {
          await ipcSocket.logout()
          if (isForce) window.close()
        },
        async openDirInExplorer(_path) {},
        async clipboardReadText() {
          return navigator.clipboard.readText()
        },
        async clipboardWriteText(text) {
          await navigator.clipboard.writeText(text)
        },
        async getLoginDevices() {
          return ipcSocket.remote.getLoginDevices()
        },
        async removeLoginDevice(id) {
          return ipcSocket.remote.removeLoginDevice(id)
        },
        async openUrl(url) {
          window.open(url)
        },
        async getHotkeyStatus() {
          return new Map()
        },
        ...createClientDesktopLyric(ipcSocket),
      }
      onConnected(ipc)
    },
  })
}

// @ts-expect-error
window.__anylisten_ipc_init__ = connectIPCService
