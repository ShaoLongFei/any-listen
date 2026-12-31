import { ipc } from '../ipc'

export const getExtensionErrorMessage = async () => {
  return ipc.getExtensionErrorMessage()
}

export const getExtensionList = async () => {
  return ipc.getExtensionList()
}

export const getOnlineExtensionList: Koda.IPC.ServerIPC['getOnlineExtensionList'] = async (opts) => {
  return ipc.getOnlineExtensionList(opts)
}
export const getOnlineExtensionDetail: Koda.IPC.ServerIPC['getOnlineExtensionDetail'] = async (id) => {
  return ipc.getOnlineExtensionDetail(id)
}
export const getOnlineCategories: Koda.IPC.ServerIPC['getOnlineCategories'] = async () => {
  return ipc.getOnlineCategories()
}
export const getOnlineTags: Koda.IPC.ServerIPC['getOnlineTags'] = async () => {
  return ipc.getOnlineTags()
}

export const downloadAndParseExtension: Koda.IPC.ServerIPC['downloadAndParseExtension'] = async (url, manifest) => {
  return ipc.downloadAndParseExtension(url, manifest)
}

export const installExtension: Koda.IPC.ServerIPC['installExtension'] = async (tempExtension) => {
  return ipc.installExtension(tempExtension)
}

export const updateExtension: Koda.IPC.ServerIPC['updateExtension'] = async (tempExtension) => {
  return ipc.updateExtension(tempExtension)
}

export const startExtension: Koda.IPC.ServerIPC['startExtension'] = async (id) => {
  return ipc.startExtension(id)
}

export const enableExtension: Koda.IPC.ServerIPC['enableExtension'] = async (id) => {
  return ipc.enableExtension(id)
}

export const disableExtension: Koda.IPC.ServerIPC['disableExtension'] = async (id) => {
  return ipc.disableExtension(id)
}

export const restartExtension: Koda.IPC.ServerIPC['restartExtension'] = async (id) => {
  return ipc.restartExtension(id)
}

export const uninstallExtension: Koda.IPC.ServerIPC['uninstallExtension'] = async (id) => {
  return ipc.uninstallExtension(id)
}

export const restartExtensionHost: Koda.IPC.ServerIPC['restartExtensionHost'] = async () => {
  return ipc.restartExtensionHost()
}

export const getResourceList: Koda.IPC.ServerIPC['getResourceList'] = async () => {
  return ipc.getResourceList()
}

export const getNewVersionInfo: Koda.IPC.ServerIPC['getNewVersionInfo'] = async () => {
  return ipc.getNewVersionInfo()
}

export const getAllExtensionSettings: Koda.IPC.ServerIPC['getAllExtensionSettings'] = async () => {
  return ipc.getAllExtensionSettings()
}

export const getExtensionConfigValues: Koda.IPC.ServerIPC['getExtensionConfigValues'] = async (extId, fields) => {
  return ipc.getExtensionConfigValues(extId, fields)
}

export const updateExtensionSettings: Koda.IPC.ServerIPC['updateExtensionSettings'] = async (extId, config) => {
  return ipc.updateExtensionSettings(extId, config)
}

export const getExtensionLastLogs: Koda.IPC.ServerIPC['getExtensionLastLogs'] = async (extId) => {
  return ipc.getExtensionLastLogs(extId)
}
export const clearExtensionLogs: Koda.IPC.ServerIPC['clearExtensionLogs'] = async (extId) => {
  return ipc.clearExtensionLogs(extId)
}
