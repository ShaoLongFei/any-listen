import {
  createSharedPreloadClient,
  createSharedPreloadExpose,
  type PreloadExtensionChannel,
} from '@any-listen/host-core/preload'

import { createIPC } from '@/preload/ipc'
import type { IPCSocket } from '@/preload/ws'

import { createClientDesktopLyric } from './desktopLyric'

console.log('preload win main')

export type ExposeFunctions = AnyListen.IPC.ClientIPCActions<IPCSocket>
export type ExposeServerFunctions = Omit<
  AnyListen.IPC.ServerIPC,
  | 'exitApp'
  | 'showOpenDialog'
  | 'showSaveDialog'
  | 'openDirInExplorer'
  | 'openDevTools'
  | 'getSystemFonts'
  | 'minWindow'
  | 'fullscreenWindow'
>
export type ClientCall = AnyListen.IPC.ClientIPC

let host = `${location.origin}${location.pathname}`
if (import.meta.env.DEV) host = 'http://localhost:9500'

const connectIPCService: AnyListen.IPC.ConnectIPCSrivice = ({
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
      const ipc = {
        ...createSharedPreloadClient({
          remote: ipcSocket.remote as AnyListen.IPC.ServerIPC,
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
        async fileSystemAction(action) {
          return ipcSocket.remote.fileSystemAction(action)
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
      } satisfies ExposeServerFunctions & Pick<AnyListen.IPC.ServerIPC, 'openDirInExplorer'>
      onConnected(ipc as AnyListen.IPC.ServerIPC)
    },
  })
}

// @ts-expect-error
window.__anylisten_ipc_init__ = connectIPCService
