import type { PreloadRemoteChannels } from '.'

export const createExposeExtension = (client: AnyListen.IPC.ClientIPC) => {
  return {
    async extensionEvent(_event, action) {
      return client.extensionEvent(action)
    },
  } satisfies Partial<AnyListen.IPC.ClientIPCActions<unknown>>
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
    async downloadAndParseExtension(url, manifest) {
      return extension.downloadAndParseExtension(url, manifest)
    },
    async installExtension(tempExtension) {
      return extension.installExtension(tempExtension)
    },
    async updateExtension(tempExtension) {
      return extension.updateExtension(tempExtension)
    },
    async startExtension(id) {
      return extension.startExtension(id)
    },
    async enableExtension(id) {
      return extension.enableExtension(id)
    },
    async disableExtension(id) {
      return extension.disableExtension(id)
    },
    async restartExtension(id) {
      return extension.restartExtension(id)
    },
    async uninstallExtension(id) {
      return extension.uninstallExtension(id)
    },
    async restartExtensionHost() {
      return extension.restartExtensionHost()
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
    async updateExtensionSettings(extId, config) {
      return extension.updateExtensionSettings(extId, config)
    },
    async executeCommand(commandName, args) {
      return extension.executeCommand(commandName, args)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
