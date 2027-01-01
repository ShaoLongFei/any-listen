import { desktopIpc, ipc } from '../ipc'

export const getExtensionErrorMessage = async () => {
  return ipc.getExtensionErrorMessage()
}

export const getExtensionList = async () => {
  return ipc.getExtensionList()
}

export const getOnlineExtensionList: Koda.IPC.CoreRpc['getOnlineExtensionList'] = async (opts) => {
  return ipc.getOnlineExtensionList(opts)
}
export const getOnlineExtensionDetail: Koda.IPC.CoreRpc['getOnlineExtensionDetail'] = async (id) => {
  return ipc.getOnlineExtensionDetail(id)
}
export const getOnlineCategories: Koda.IPC.CoreRpc['getOnlineCategories'] = async () => {
  return ipc.getOnlineCategories()
}
export const getOnlineTags: Koda.IPC.CoreRpc['getOnlineTags'] = async () => {
  return ipc.getOnlineTags()
}

export const downloadAndParseExtension: Koda.IPC.DesktopHostRpc['downloadAndParseExtension'] = async (
  url,
  manifest
) => {
  return desktopIpc.downloadAndParseExtension(url, manifest)
}

export const installExtension: Koda.IPC.DesktopHostRpc['installExtension'] = async (tempExtension) => {
  return desktopIpc.installExtension(tempExtension)
}

export const updateExtension: Koda.IPC.DesktopHostRpc['updateExtension'] = async (tempExtension) => {
  return desktopIpc.updateExtension(tempExtension)
}

export const startExtension: Koda.IPC.DesktopHostRpc['startExtension'] = async (id) => {
  return desktopIpc.startExtension(id)
}

export const enableExtension: Koda.IPC.DesktopHostRpc['enableExtension'] = async (id) => {
  return desktopIpc.enableExtension(id)
}

export const disableExtension: Koda.IPC.DesktopHostRpc['disableExtension'] = async (id) => {
  return desktopIpc.disableExtension(id)
}

export const restartExtension: Koda.IPC.DesktopHostRpc['restartExtension'] = async (id) => {
  return desktopIpc.restartExtension(id)
}

export const uninstallExtension: Koda.IPC.DesktopHostRpc['uninstallExtension'] = async (id) => {
  return desktopIpc.uninstallExtension(id)
}

export const restartExtensionHost: Koda.IPC.DesktopHostRpc['restartExtensionHost'] = async () => {
  return desktopIpc.restartExtensionHost()
}

export const getResourceList: Koda.IPC.CoreRpc['getResourceList'] = async () => {
  return ipc.getResourceList()
}

export const getNewVersionInfo: Koda.IPC.CoreRpc['getNewVersionInfo'] = async () => {
  return ipc.getNewVersionInfo()
}

export const getAllExtensionSettings: Koda.IPC.CoreRpc['getAllExtensionSettings'] = async () => {
  return ipc.getAllExtensionSettings()
}

export const getExtensionConfigValues: Koda.IPC.CoreRpc['getExtensionConfigValues'] = async (extId, fields) => {
  return ipc.getExtensionConfigValues(extId, fields)
}

export const updateExtensionSettings: Koda.IPC.DesktopHostRpc['updateExtensionSettings'] = async (extId, config) => {
  return desktopIpc.updateExtensionSettings(extId, config)
}

export const getExtensionLastLogs: Koda.IPC.CoreRpc['getExtensionLastLogs'] = async (extId) => {
  return ipc.getExtensionLastLogs(extId)
}
export const clearExtensionLogs: Koda.IPC.CoreRpc['clearExtensionLogs'] = async (extId) => {
  return ipc.clearExtensionLogs(extId)
}
