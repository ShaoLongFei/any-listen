import { showFileSaveModal, showFileSelectModal } from '../fs/fileSelectModal'
import { ipc } from '../ipc'

export const getAppInfo: Koda.IPC.ServerIPC['getAppInfo'] = async () => {
  return ipc.getAppInfo()
}

export const getSetting: Koda.IPC.ServerIPC['getSetting'] = async () => {
  return ipc.getSetting()
}
export const setSetting: Koda.IPC.ServerIPC['setSetting'] = async (setting) => {
  await ipc.setSetting(setting)
}

export const sendInitedEvent = async () => {
  return ipc.inited()
}

export const setSystemThemeMode = async (isDark: boolean) => {
  return ipc.setSystemThemeMode(isDark)
}

export const minWindow = async () => {
  return ipc.minWindow()
}
export const closeWindow = async () => {
  return ipc.closeWindow(false)
}
export const closeWindowForce = async () => {
  return ipc.closeWindow(true)
}
export const exitApp = async () => {
  return ipc.exitApp()
}
export const fullscreenWindow = async (isFull: boolean) => {
  return ipc.fullscreenWindow(isFull)
}
export const showOpenDialog: Koda.IPC.ServerIPC['showOpenDialog'] = async (opts) => {
  if (import.meta.env.VITE_IS_WEB) {
    return showFileSelectModal(opts)
  }
  return ipc.showOpenDialog(opts)
}
export const showSaveDialog: Koda.IPC.ServerIPC['showSaveDialog'] = async (opts) => {
  if (import.meta.env.VITE_IS_WEB) {
    return showFileSaveModal(opts)
  }
  if (opts.defaultFileName) opts.defaultPath = opts.defaultFileName
  return ipc.showSaveDialog(opts)
}
export const openDirInExplorer: Koda.IPC.ServerIPC['openDirInExplorer'] = async (path) => {
  return ipc.openDirInExplorer(path)
}

export const clipboardReadText = async () => {
  return ipc.clipboardReadText()
}
export const clipboardWriteText = async (text: string) => {
  await ipc.clipboardWriteText(text)
}

export const getLoginDevices: Koda.IPC.ServerIPC['getLoginDevices'] = async () => {
  return ipc.getLoginDevices()
}
export const removeLoginDevice: Koda.IPC.ServerIPC['removeLoginDevice'] = async (id) => {
  return ipc.removeLoginDevice(id)
}
export const openDevTools: Koda.IPC.ServerIPC['openDevTools'] = async () => {
  return ipc.openDevTools()
}
export const openUrl: Koda.IPC.ServerIPC['openUrl'] = async (url) => {
  return ipc.openUrl(url)
}

export const getCurrentVersionInfo: Koda.IPC.ServerIPC['getCurrentVersionInfo'] = async () => {
  return ipc.getCurrentVersionInfo()
}

const INTERNAL_FONT = '"Inter Variable"'
export const getSystemFonts: Koda.IPC.ServerIPC['getSystemFonts'] = async () => {
  return ipc.getSystemFonts().then((fonts) => {
    const fontSet = new Set(fonts)
    return fontSet.has(INTERNAL_FONT) ? Array.from(fontSet) : [INTERNAL_FONT, ...Array.from(fontSet)]
  })
}

export const getCacheSize: Koda.IPC.ServerIPC['getCacheSize'] = async () => {
  return ipc.getCacheSize()
}
export const getResourceCacheDetail: Koda.IPC.ServerIPC['getResourceCacheDetail'] = async () => {
  return ipc.getResourceCacheDetail()
}
export const deleteResourceCacheItem: Koda.IPC.ServerIPC['deleteResourceCacheItem'] = async (key) => {
  return ipc.deleteResourceCacheItem(key)
}
export const clearCache: Koda.IPC.ServerIPC['clearCache'] = async () => {
  return ipc.clearCache()
}

export const getAppLogs: Koda.IPC.ServerIPC['getAppLogs'] = async (type) => {
  return ipc.getAppLogs(type)
}
export const clearAppLog: Koda.IPC.ServerIPC['clearAppLog'] = async (type) => {
  return ipc.clearAppLog(type)
}

export const executeCommand = async (cmd: string, ...args: unknown[]) => {
  return ipc.executeCommand(cmd, args)
}
