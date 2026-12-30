import { logs } from '@any-listen/app/modules/logs'
import { proxyServerState } from '@any-listen/app/modules/proxyServer/state'
import { workers } from '@any-listen/app/modules/worker'
import type { HostAdapter } from '@any-listen/host-core/adapter'
import { joinPath } from '@any-listen/nodejs'

import { appEvent, appState, updateSetting as updateSettingRaw } from '@/app'
import { boxTools } from '@/modules/extension/clientTools'
import { winMainEvent } from '@/renderer/winMain/event'
import {
  clearCache as clearAppCache,
  getCacheSize as getAppCacheSize,
  getWebContents,
} from '@/renderer/winMain/main'
import { rendererIPC } from '@/renderer/winMain/rendererEvent'
import { log } from '@/shared/log'
import { getStore } from '@/shared/store'
import { startExtensionServiceWorker } from '@/worker/extenstion'

import { assertDesktopMainSession } from './assertDesktopMainSession'

export { assertDesktopMainSession }

const safeInvoke = (invoke: (client: AnyListen.IPC.ClientIPC) => Promise<unknown> | void) => {
  try {
    void Promise.resolve(invoke(rendererIPC)).catch(() => {})
  } catch {}
}

export function createDesktopHostAdapter(): HostAdapter<Electron.IpcMainEvent> {
  return {
    kind: 'desktop',
    getAccountId: () => '__default__',
    runInAccountContext<T>(_accountId: string, fn: () => T): T {
      return fn()
    },
    getDataPath: () => appState.dataPath,
    getAppInfo: () => ({
      machineId: appState.machineId,
      proxyServerHost: proxyServerState.proxyHost,
      version: appState.version,
    }),
    getSetting: () => appState.appSetting,
    async updateSetting(setting) {
      updateSettingRaw(setting)
      return setting
    },
    workers: {
      get dbService() {
        return workers.dbService
      },
      get extensionService() {
        return workers.extensionService
      },
      get utilService() {
        return workers.utilService
      },
    },
    stores: {
      getStore: (name) => getStore(name),
    },
    transport: {
      getSessionKey: (event) => event.sender,
      onSessionClose(event, cleanup) {
        event.sender.once('destroyed', cleanup)
      },
      assertMainSession(event) {
        assertDesktopMainSession(event, getWebContents)
      },
      onSessionInited() {
        winMainEvent.inited()
      },
      async sendCommandToSession(_event, command, args) {
        try {
          await Promise.resolve(rendererIPC.executeCommand(command, args)).catch(() => {})
        } catch {}
      },
      broadcastToAccount(_channel, invoke) {
        safeInvoke(invoke)
      },
      broadcastToScope(_accountScope, _channel, invoke) {
        safeInvoke(invoke)
      },
      broadcastToAll(_channel, invoke) {
        safeInvoke(invoke)
      },
    },
    events: {
      onAppInited(listener) {
        appEvent.on('inited', listener)
        return () => {
          appEvent.off('inited', listener)
        }
      },
      onConfigUpdated(listener) {
        appEvent.on('updated_config', listener)
        return () => {
          appEvent.off('updated_config', listener)
        }
      },
      onLocaleChanged(listener) {
        appEvent.on('locale_change', listener)
        return () => {
          appEvent.off('locale_change', listener)
        }
      },
      onProxyChanged(listener) {
        const handler = (host: string, port: string) => {
          listener({ host, port })
        }
        appEvent.on('proxy_changed', handler)
        return () => {
          appEvent.off('proxy_changed', handler)
        }
      },
    },
    extension: {
      getSetupConfig() {
        return {
          preloadPath: joinPath(__dirname, '../extension-preload.js'),
          proxy: { host: appState.proxy.host, port: appState.proxy.port },
          allowRuntimeMirrorUpdate: true,
        }
      },
      async restartExtensionWorker(exposedFuncs) {
        await startExtensionServiceWorker(exposedFuncs as AnyListen.IPCExtension.MainIPCActions)
      },
      ui: {
        async showMessageBox(extId, options) {
          const opts = options as AnyListen.IPCCommon.MessageDialogOptions
          if (opts.modal) {
            return boxTools.showBox('', extId, async () => {
              return rendererIPC.showMessageBox('', extId, opts)
            })
          }
          return rendererIPC.showMessageBox('', extId, opts)
        },
        async showMessageBoxWithKey(key, extId, options) {
          if (options.modal) {
            return boxTools.showBox(key, extId, async () => {
              return rendererIPC.showMessageBox(key, extId, options)
            })
          }
          return rendererIPC.showMessageBox(key, extId, options)
        },
        closeMessageBox(key) {
          boxTools.closeBox(key)
        },
        async showInputBox(extId, options) {
          const opts = options as Omit<AnyListen.IPCCommon.InputDialogOptions, 'validateInput'>
          return boxTools.showBox('', extId, async () => {
            return rendererIPC.showInputBox('', extId, opts, undefined)
          })
        },
        async showInputBoxWithKey(key, extId, options, validateInput) {
          return boxTools.showBox(key, extId, async () => {
            return rendererIPC.showInputBox(key, extId, options, validateInput)
          })
        },
        async showOpenBox(extId, options) {
          const opts = options as AnyListen.IPCCommon.OpenDialogOptions
          return boxTools.showBox('', extId, async () => {
            return rendererIPC.showOpenBox('', extId, opts)
          })
        },
        async showOpenBoxWithKey(key, extId, options) {
          return boxTools.showBox(key, extId, async () => {
            return rendererIPC.showOpenBox(key, extId, options)
          })
        },
        async showSaveBox(extId, options) {
          const opts = options as AnyListen.IPCCommon.SaveDialogOptions
          return boxTools.showBox('', extId, async () => {
            return rendererIPC.showSaveBox('', extId, opts)
          })
        },
        async showSaveBoxWithKey(key, extId, options) {
          return boxTools.showBox(key, extId, async () => {
            return rendererIPC.showSaveBox(key, extId, options)
          })
        },
      },
    },
    cacheExtras: {
      getExtraCacheSize: getAppCacheSize,
      clearExtraCache: clearAppCache,
    },
    logger: {
      info(...args) {
        logs.App.logcat.info(...args)
      },
      warn(...args) {
        logs.App.logcat.warn(...args)
        log.warn(...args)
      },
      error(...args) {
        logs.App.logcat.error(...args)
        log.error(...args)
      },
    },
  }
}

export const desktopHostAdapter = createDesktopHostAdapter()
