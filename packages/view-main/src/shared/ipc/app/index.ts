import { showFileSaveModal, showFileSelectModal } from '../fs/fileSelectModal'
import { desktopIpc, ipc, webIpc } from '../ipc'

export const getAppInfo: Koda.IPC.CoreRpc['getAppInfo'] = async () => {
  return ipc.getAppInfo()
}

export const getSetting: Koda.IPC.CoreRpc['getSetting'] = async () => {
  return ipc.getSetting()
}
export const setSetting: Koda.IPC.CoreRpc['setSetting'] = async (setting) => {
  await ipc.setSetting(setting)
}

export const sendInitedEvent = async () => {
  return ipc.inited()
}

export const sendLyricWindowSnapshot: Koda.IPC.CoreRpc['sendLyricWindowSnapshot'] = async (snapshot) => {
  return ipc.sendLyricWindowSnapshot(snapshot)
}

export const setSystemThemeMode = async (isDark: boolean) => {
  return webIpc.setSystemThemeMode(isDark)
}

export const minWindow = async () => {
  return desktopIpc.minWindow()
}
export const closeWindow = async () => {
  return import.meta.env.VITE_IS_WEB ? webIpc.closeWindow(false) : desktopIpc.closeWindow(false)
}
export const closeWindowForce = async () => {
  return import.meta.env.VITE_IS_WEB ? webIpc.closeWindow(true) : desktopIpc.closeWindow(true)
}
export const exitApp = async () => {
  return desktopIpc.exitApp()
}
export const fullscreenWindow = async (isFull: boolean) => {
  return desktopIpc.fullscreenWindow(isFull)
}
export const showOpenDialog: Koda.IPC.DesktopHostRpc['showOpenDialog'] = async (opts) => {
  if (import.meta.env.VITE_IS_WEB) {
    return showFileSelectModal(opts)
  }
  return desktopIpc.showOpenDialog(opts)
}
export const showSaveDialog: Koda.IPC.DesktopHostRpc['showSaveDialog'] = async (opts) => {
  if (import.meta.env.VITE_IS_WEB) {
    return showFileSaveModal(opts)
  }
  if (opts.defaultFileName) opts.defaultPath = opts.defaultFileName
  return desktopIpc.showSaveDialog(opts)
}
export const openDirInExplorer: Koda.IPC.DesktopHostRpc['openDirInExplorer'] = async (path) => {
  return import.meta.env.VITE_IS_WEB ? webIpc.openDirInExplorer(path) : desktopIpc.openDirInExplorer(path)
}

export const clipboardReadText = async () => {
  return import.meta.env.VITE_IS_WEB ? webIpc.clipboardReadText() : desktopIpc.clipboardReadText()
}
export const clipboardWriteText = async (text: string) => {
  await (import.meta.env.VITE_IS_WEB ? webIpc.clipboardWriteText(text) : desktopIpc.clipboardWriteText(text))
}

export const getLoginDevices: Koda.IPC.WebHostRpc['getLoginDevices'] = async () => {
  return webIpc.getLoginDevices()
}
export const removeLoginDevice: Koda.IPC.WebHostRpc['removeLoginDevice'] = async (id) => {
  return webIpc.removeLoginDevice(id)
}
export const openDevTools: Koda.IPC.DesktopHostRpc['openDevTools'] = async () => {
  return desktopIpc.openDevTools()
}
export const openUrl: Koda.IPC.DesktopHostRpc['openUrl'] = async (url) => {
  return import.meta.env.VITE_IS_WEB ? webIpc.openUrl(url) : desktopIpc.openUrl(url)
}

export const getCurrentVersionInfo: Koda.IPC.CoreRpc['getCurrentVersionInfo'] = async () => {
  return ipc.getCurrentVersionInfo()
}

const INTERNAL_FONT = '"Inter Variable"'
export const getSystemFonts: Koda.IPC.DesktopHostRpc['getSystemFonts'] = async () => {
  return desktopIpc.getSystemFonts().then((fonts) => {
    const fontSet = new Set(fonts)
    return fontSet.has(INTERNAL_FONT) ? Array.from(fontSet) : [INTERNAL_FONT, ...Array.from(fontSet)]
  })
}

export const getCacheSize: Koda.IPC.CoreRpc['getCacheSize'] = async () => {
  return ipc.getCacheSize()
}
export const getResourceCacheDetail: Koda.IPC.CoreRpc['getResourceCacheDetail'] = async () => {
  return ipc.getResourceCacheDetail()
}
export const deleteResourceCacheItem: Koda.IPC.CoreRpc['deleteResourceCacheItem'] = async (key) => {
  return ipc.deleteResourceCacheItem(key)
}
export const clearCache: Koda.IPC.CoreRpc['clearCache'] = async () => {
  return ipc.clearCache()
}

export const getAppLogs: Koda.IPC.CoreRpc['getAppLogs'] = async (type) => {
  return ipc.getAppLogs(type)
}
export const clearAppLog: Koda.IPC.CoreRpc['clearAppLog'] = async (type) => {
  return ipc.clearAppLog(type)
}

export const executeCommand = async (cmd: string, ...args: unknown[]) => {
  return ipc.executeCommand(cmd, args)
}
