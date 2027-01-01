import {
  clearCache as defaultClearCache,
  deleteResourceCacheItem as defaultDeleteResourceCacheItem,
  getCacheSize as defaultGetCacheSize,
  getResourceCacheDetail as defaultGetResourceCacheDetail,
} from '@koda/app/cache'
import { logs as defaultLogs } from '@koda/app/modules/logs'

import type { HostAdapter } from '../adapter'
import type { SharedHostModules } from '../modules'

export interface AppHandlerOptions {
  cache?: {
    getCacheSize?: typeof defaultGetCacheSize
    getResourceCacheDetail?: typeof defaultGetResourceCacheDetail
    deleteResourceCacheItem?: typeof defaultDeleteResourceCacheItem
    clearCache?: typeof defaultClearCache
  }
  logs?: typeof defaultLogs
}

export function createExposeApp<TSession>(
  host: HostAdapter<TSession>,
  services: Pick<SharedHostModules, 'command'>,
  options: AppHandlerOptions = {}
) {
  const getCacheSizeFn = options.cache?.getCacheSize ?? defaultGetCacheSize
  const getResourceCacheDetailFn = options.cache?.getResourceCacheDetail ?? defaultGetResourceCacheDetail
  const deleteResourceCacheItemFn = options.cache?.deleteResourceCacheItem ?? defaultDeleteResourceCacheItem
  const clearCacheFn = options.cache?.clearCache ?? defaultClearCache
  const logs = options.logs ?? defaultLogs

  const notifyResourceCacheUpdated = () => {
    host.transport.broadcastToAll('default', (client) => {
      void Promise.resolve(client.cacheUpdated('resource')).catch(() => {})
    })
  }

  return {
    async inited(session: TSession) {
      host.transport.onSessionInited(session)
    },
    async getAppInfo(_session: TSession) {
      const appInfo = host.getAppInfo()
      return {
        machineId: appInfo.machineId,
        proxyServerHost: appInfo.proxyServerHost,
      }
    },
    async getSetting(_session: TSession) {
      return host.getSetting()
    },
    async setSetting(_session: TSession, setting: Partial<Koda.AppSetting>) {
      await host.updateSetting(setting)
    },
    async getCurrentVersionInfo(_session: TSession) {
      return host.getAppInfo().version
    },
    async getCacheSize(_session: TSession) {
      if (!host.cacheExtras) return getCacheSizeFn()
      const [extraSize, cacheSize] = await Promise.all([host.cacheExtras.getExtraCacheSize(), getCacheSizeFn()])
      return extraSize + cacheSize
    },
    async getResourceCacheDetail(_session: TSession) {
      if (!host.cacheExtras) return getResourceCacheDetailFn()
      const [extraSize, detail] = await Promise.all([host.cacheExtras.getExtraCacheSize(), getResourceCacheDetailFn()])
      return {
        ...detail,
        totalSize: detail.totalSize + extraSize,
        legacySize: detail.legacySize + extraSize,
      }
    },
    async deleteResourceCacheItem(_session: TSession, key: string) {
      const deleted = await deleteResourceCacheItemFn(key)
      if (deleted) notifyResourceCacheUpdated()
      return deleted
    },
    async clearCache(_session: TSession) {
      if (host.cacheExtras) {
        await Promise.all([host.cacheExtras.clearExtraCache(), clearCacheFn()])
      } else {
        await clearCacheFn()
      }
      notifyResourceCacheUpdated()
    },
    async getAppLogs(_session: TSession, type: Koda.LogType) {
      return logs[type].getLogs()
    },
    async clearAppLog(_session: TSession, type: Koda.LogType) {
      await logs[type].clearLog()
    },
    async sendLyricWindowSnapshot(session: TSession, snapshot: Koda.DesktopLyric.LyricWindowSnapshot) {
      if (!snapshot || typeof snapshot.rev !== 'number' || !Number.isFinite(snapshot.rev)) {
        throw new Error('Invalid LyricWindowSnapshot: rev must be a finite number')
      }
      await host.transport.relayLyricWindowSnapshot(session, snapshot)
    },
    async executeCommand(_session: TSession, commandName: string, args: unknown[]) {
      return services.command.executeCommand(commandName, ...args)
    },
  }
}
