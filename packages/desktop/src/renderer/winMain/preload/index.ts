import { IPC_CHANNEL_NAMES } from '@koda/common/constants'
import { createSharedPreloadClient, createSharedPreloadExpose } from '@koda/host-core/preload'
import { ipcRenderer } from 'electron'

import { IPC_NAMES } from '@/shared/ipc/names'
import { createMainCall } from '@/shared/ipc/renderer'

import './env'

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'

export type ExposeFunctions = Koda.IPC.ClientIPCActions<Electron.IpcRendererEvent>
export type ExposeServerFunctions = Omit<
  Koda.IPC.ServerIPC,
  | 'fileSystemAction'
  | 'getLoginDevices'
  | 'removeLoginDevice'
  | 'logout'
  | 'setSystemThemeMode'
  | 'showDesktopLyric'
  | 'hideDesktopLyric'
>
export type MainCall = Koda.IPC.ServerIPC
export type ClientCall = Koda.IPC.ClientIPC

console.log('preload')

const connectIPCService: Koda.IPC.ConnectIPCSrivice = ({ onConnected, clientCall }) => {
  ipcRenderer.on(IPC_CHANNEL_NAMES.WIN_LYRIC_CHANNEL_PORT, (event) => {
    // @ts-expect-error
    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    window.postMessage(IPC_CHANNEL_NAMES.WIN_LYRIC_CHANNEL_PORT, '*', event.ports)
  })
  const exposeObj: ExposeFunctions = createSharedPreloadExpose(clientCall)
  const mainCallUtil = createMainCall<Koda.IPC.ServerIPC>(IPC_NAMES.VIEW_MAIN, exposeObj)
  const mainCall = mainCallUtil.remote

  const ipc = {
    ...createSharedPreloadClient({ remote: mainCall }),
    async minWindow() {
      return mainCall.minWindow()
    },
    async closeWindow(isForce) {
      return mainCall.closeWindow(isForce)
    },
    async exitApp() {
      return mainCall.exitApp()
    },
    async fullscreenWindow(isFull) {
      return mainCall.fullscreenWindow(isFull)
    },
    async showOpenDialog(opts) {
      return mainCall.showOpenDialog(opts)
    },
    async showSaveDialog(opts) {
      return mainCall.showSaveDialog(opts)
    },
    async openDirInExplorer(path) {
      return mainCall.openDirInExplorer(path)
    },
    async clipboardReadText() {
      return mainCall.clipboardReadText()
    },
    async clipboardWriteText(text) {
      return mainCall.clipboardWriteText(text)
    },
    async openDevTools() {
      return mainCall.openDevTools()
    },
    async openUrl(url) {
      return mainCall.openUrl(url)
    },
    async getSystemFonts() {
      return mainCall.getSystemFonts()
    },
    async getHotkeyStatus() {
      return mainCall.getHotkeyStatus()
    },
  } satisfies ExposeServerFunctions
  onConnected(ipc as Koda.IPC.ServerIPC)
}

// @ts-expect-error
// eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
window.__anylisten_ipc_init__ = connectIPCService
