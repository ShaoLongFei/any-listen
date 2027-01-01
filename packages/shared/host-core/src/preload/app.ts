import type { PreloadRemoteChannels } from '.'

export const createExposeApp = (client: Koda.IPC.ClientIPC) => {
  return {
    async settingChanged(_event, keys, setting) {
      return client.settingChanged(keys, setting)
    },
    async deeplink(_event, deeplink) {
      return client.deeplink(deeplink)
    },
    async winShow(_event, show) {
      return client.winShow(show)
    },
    async fullscreen(_event, isFullscreen) {
      return client.fullscreen(isFullscreen)
    },
    async showMessageBox(_event, key, extId, options) {
      return client.showMessageBox(key, extId, options)
    },
    async showInputBox(_event, key, extId, options, validateInput) {
      return client.showInputBox(key, extId, options, validateInput)
    },
    async showOpenBox(_event, key, extId, options) {
      return client.showOpenBox(key, extId, options)
    },
    async showSaveBox(_event, key, extId, options) {
      return client.showSaveBox(key, extId, options)
    },
    async closeMessageBox(_event, key) {
      return client.closeMessageBox(key)
    },
    async appLog(_event, type, log) {
      return client.appLog(type, log)
    },
    async cacheUpdated(_event, kind) {
      return client.cacheUpdated(kind)
    },
    async audioResolveStage(_event, traceId, stage) {
      return client.audioResolveStage(traceId, stage)
    },
    async executeCommand(_event, commandName, args) {
      return client.executeCommand(commandName, args)
    },
  } satisfies Partial<Koda.IPC.ClientIPCActions<unknown>>
}

// Note: executeCommand is intentionally owned solely by preload/extension.ts
// so spread order cannot override the extension channel's 60s timeout.
export const createClientApp = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async getAppInfo() {
      return remote.getAppInfo()
    },
    async getSetting() {
      return remote.getSetting()
    },
    async setSetting(setting) {
      return remote.setSetting(setting)
    },
    async inited() {
      return remote.inited()
    },
    async getCurrentVersionInfo() {
      return remote.getCurrentVersionInfo()
    },
    async getCacheSize() {
      return remote.getCacheSize()
    },
    async getResourceCacheDetail() {
      return remote.getResourceCacheDetail()
    },
    async deleteResourceCacheItem(key) {
      return remote.deleteResourceCacheItem(key)
    },
    async clearCache() {
      return remote.clearCache()
    },
    async getAppLogs(type) {
      return remote.getAppLogs(type)
    },
    async clearAppLog(type) {
      return remote.clearAppLog(type)
    },
    async sendLyricWindowSnapshot(snapshot) {
      return remote.sendLyricWindowSnapshot(snapshot)
    },
  } satisfies Partial<Koda.IPC.CoreRpc>
}
