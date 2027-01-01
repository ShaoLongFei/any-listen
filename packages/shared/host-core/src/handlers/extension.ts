import type { SharedHostModules } from '../modules'

/**
 * Core read-only & log query extension RPC handlers exposed on both Desktop and Web hosts.
 */
export function createExposeCoreExtension<TSession>(services: Pick<SharedHostModules, 'extension'>) {
  return {
    async getExtensionErrorMessage(_session: TSession) {
      return services.extension.getExtensionErrorMessage()
    },
    async getExtensionList(_session: TSession) {
      return services.extension.getExtensionList()
    },
    async getOnlineExtensionList(_session: TSession, filter: Koda.IPCExtension.OnlineListFilterOptions) {
      return services.extension.getOnlineExtensionList(filter)
    },
    async getOnlineExtensionDetail(_session: TSession, id: string) {
      return services.extension.getOnlineExtensionDetail(id)
    },
    async getOnlineCategories(_session: TSession) {
      return services.extension.getOnlineCategories()
    },
    async getOnlineTags(_session: TSession) {
      return services.extension.getOnlineTags()
    },
    async getResourceList(_session: TSession) {
      return services.extension.getResourceList()
    },
    async getNewVersionInfo(_session: TSession) {
      return services.extension.getNewVersionInfo()
    },
    async getExtensionLastLogs(_session: TSession, extId?: string) {
      return services.extension.getExtensionLastLogs(extId)
    },
    async clearExtensionLogs(_session: TSession, extId?: string) {
      return services.extension.clearExtensionLogs(extId)
    },
    async getAllExtensionSettings(_session: TSession) {
      return services.extension.getAllExtensionSettings()
    },
    async getExtensionConfigValues(_session: TSession, extId: string, fields: string[]) {
      return services.extension.getExtensionConfigValues(extId, fields)
    },
  }
}

/**
 * Desktop-only extension lifecycle & settings mutation RPC handlers. Never registered on Web.
 */
export function createExposeDesktopExtension<TSession>(services: Pick<SharedHostModules, 'extension'>) {
  return {
    async downloadAndParseExtension(
      _session: TSession,
      url: string,
      manifest?: Koda.IPCExtension.RemoteOnlineListItem | Koda.IPCExtension.RemoteOnlineDetail
    ) {
      return services.extension.downloadAndParseExtension(url, manifest)
    },
    async installExtension(_session: TSession, tempExtension: Koda.Extension.Extension) {
      return services.extension.installExtension(tempExtension)
    },
    async updateExtension(_session: TSession, tempExtension: Koda.Extension.Extension) {
      return services.extension.updateExtension(tempExtension)
    },
    async startExtension(_session: TSession, extension: string) {
      return services.extension.startExtension(extension)
    },
    async enableExtension(_session: TSession, id: string) {
      return services.extension.enableExtension(id)
    },
    async disableExtension(_session: TSession, id: string) {
      return services.extension.disableExtension(id)
    },
    async restartExtension(_session: TSession, id: string) {
      return services.extension.restartExtension(id)
    },
    async uninstallExtension(_session: TSession, id: string) {
      return services.extension.uninstallExtension(id)
    },
    async restartExtensionHost(_session: TSession) {
      return services.extension.restartExtensionHost()
    },
    async updateExtensionSettings(_session: TSession, extId: string, config: Record<string, unknown>) {
      return services.extension.updateExtensionSettings(extId, config)
    },
  }
}
