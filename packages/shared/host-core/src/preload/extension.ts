import type { PreloadRemoteChannels } from '.'

export const createExposeExtension = (client: Koda.IPC.ClientIPC) => {
  return {
    async extensionEvent(_event, action) {
      return client.extensionEvent(action)
    },
  } satisfies Partial<Koda.IPC.ClientIPCActions<unknown>>
}

export const createClientExtension = (channels: PreloadRemoteChannels) => {
  const extension = channels.extension ?? channels.remote
  return {
    async getExtensionErrorMessage() {
      return extension.getExtensionErrorMessage()
    },
    async getExtensionList() {
      return extension.getExtensionList()
    },
    async getOnlineExtensionList(options) {
      return extension.getOnlineExtensionList(options)
    },
    async getOnlineExtensionDetail(id) {
      return extension.getOnlineExtensionDetail(id)
    },
    async getOnlineCategories() {
      return extension.getOnlineCategories()
    },
    async getOnlineTags() {
      return extension.getOnlineTags()
    },
    async getResourceList() {
      return extension.getResourceList()
    },
    async getNewVersionInfo() {
      return extension.getNewVersionInfo()
    },
    async getExtensionLastLogs(extId) {
      return extension.getExtensionLastLogs(extId)
    },
    async clearExtensionLogs(extId) {
      return extension.clearExtensionLogs(extId)
    },
    async getAllExtensionSettings() {
      return extension.getAllExtensionSettings()
    },
    async getExtensionConfigValues(extId, fields) {
      return extension.getExtensionConfigValues(extId, fields)
    },
    async executeCommand(commandName, args) {
      return extension.executeCommand(commandName, args)
    },
  } satisfies Partial<Koda.IPC.CoreRpc>
}

export const createClientDesktopExtension = (
  remote: Koda.IPCExtension.DesktopManagementActions
): Koda.IPCExtension.DesktopManagementActions => {
  return {
    async downloadAndParseExtension(url, manifest) {
      return remote.downloadAndParseExtension(url, manifest)
    },
    async installExtension(tempExtension) {
      return remote.installExtension(tempExtension)
    },
    async updateExtension(tempExtension) {
      return remote.updateExtension(tempExtension)
    },
    async startExtension(id) {
      return remote.startExtension(id)
    },
    async enableExtension(id) {
      return remote.enableExtension(id)
    },
    async disableExtension(id) {
      return remote.disableExtension(id)
    },
    async restartExtension(id) {
      return remote.restartExtension(id)
    },
    async uninstallExtension(id) {
      return remote.uninstallExtension(id)
    },
    async restartExtensionHost() {
      return remote.restartExtensionHost()
    },
    async updateExtensionSettings(extId, config) {
      return remote.updateExtensionSettings(extId, config)
    },
  }
}
