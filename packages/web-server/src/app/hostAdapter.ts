import { logs } from '@koda/app/modules/logs'
import { proxyServerState } from '@koda/app/modules/proxyServer/state'
import { workers } from '@koda/app/modules/worker'
import { getSettingsSectionForFlatKey, isWebWritableSettingsSection } from '@koda/domain/settings'
import type { HostAdapter, HostBroadcastChannel } from '@koda/host-core/adapter'
import { joinPath } from '@koda/nodejs'

import { appEvent, appState, getAppSetting, updateSetting as updateSettingRaw } from '@/app/app'
import { boxTools } from '@/app/modules/extension/clientTools'
import { createExtensionIconPublicPath, removeExtensionIconPublicPath } from '@/app/modules/fileSystem'
import { getCurrentAccountId, runWithAccountContext } from '@/app/shared/accountContext'
import { getStore } from '@/app/shared/store'
import { startExtensionServiceWorker } from '@/app/worker/extenstion'
import { socketEvent } from '@/modules/ipc/event'
import { broadcastAll, type ServerSocketWinMain } from '@/modules/ipc/websocket'
import { appLog, extensionLog } from '@/shared/log4js'

import { assertWebMainSession } from './assertWebMainSession'

export { assertWebMainSession }

const getChannelClient = (
  socket: ServerSocketWinMain,
  channel: HostBroadcastChannel
): Koda.IPC.ClientIPC => {
  switch (channel) {
    case 'player':
      return socket.remoteQueuePlayer as unknown as Koda.IPC.ClientIPC
    case 'list':
      return socket.remoteQueueList as unknown as Koda.IPC.ClientIPC
    case 'dislike':
      return socket.remoteQueueDislike as unknown as Koda.IPC.ClientIPC
    case 'download':
      return socket.remoteQueueDownload as unknown as Koda.IPC.ClientIPC
    case 'extension_q':
      return socket.remoteQueueExtension as unknown as Koda.IPC.ClientIPC
    case 'default':
    default:
      return socket.remote as unknown as Koda.IPC.ClientIPC
  }
}

const handleExtensionLog = (info: Koda.Extension.LogInfo) => {
  switch (info.type) {
    case 'info':
      extensionLog.info(`[${info.id}] ${info.message}`)
      break
    case 'warn':
      extensionLog.warn(`[${info.id}] ${info.message}`)
      break
    case 'error':
      extensionLog.error(`[${info.id}] ${info.message}`)
      break
    case 'debug':
      extensionLog.debug(`[${info.id}] ${info.message}`)
      break
  }
}

export function createWebHostAdapter(): HostAdapter<ServerSocketWinMain> {
  return {
    kind: 'web',
    getAccountId: () => getCurrentAccountId() ?? null,
    runInAccountContext<T>(accountId: string, fn: () => T): T {
      if (accountId === '__default__') return fn()
      return runWithAccountContext(accountId, fn)
    },
    getDataPath: () => appState.dataPath,
    getAppInfo: () => ({
      machineId: appState.machineId,
      proxyServerHost: proxyServerState.proxyHost,
      version: appState.version,
    }),
    getSetting: () => getAppSetting(),
    async updateSetting(setting) {
      const filtered: Partial<Koda.AppSetting> = {}
      for (const key of Object.keys(setting) as Array<keyof Koda.AppSetting>) {
        const section = getSettingsSectionForFlatKey(key)
        if (!section || !isWebWritableSettingsSection(section)) continue
        ;(filtered as Record<string, unknown>)[key] = setting[key]
      }
      updateSettingRaw(filtered)
      return filtered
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
      getSessionKey: (socket) => socket,
      onSessionClose(socket, cleanup) {
        socket.onClose(cleanup)
      },
      assertMainSession: assertWebMainSession,
      onSessionInited(socket) {
        socket.isInited = true
        socketEvent.new_socket_inited(socket)
      },
      sendToSession(socket, invoke) {
        void Promise.resolve(invoke(socket.remote as unknown as Koda.IPC.ClientIPC)).catch(() => {})
      },
      relayLyricWindowSnapshot(socket, snapshot) {
        const accountId = socket.keyInfo?.accountId
        if (!accountId) return
        broadcastAll((client) => {
          if (client.winType !== 'desktopLyric' || !client.isReady) return
          if (client.keyInfo?.accountId !== accountId) return
          const lyricRemote = client.remote as unknown as Koda.IPC_Lyric.ClientIPC
          void Promise.resolve(lyricRemote.onLyricWindowSnapshot?.(snapshot)).catch(() => {})
        })
      },
      broadcastToAccount(channel, invoke) {
        const accountId = getCurrentAccountId()
        if (!accountId) return
        broadcastAll((socket) => {
          if (socket.winType !== 'main' || !socket.isInited) return
          if (socket.keyInfo?.accountId !== accountId) return
          void invoke(getChannelClient(socket, channel))
        })
      },
      broadcastToScope(accountScope, channel, invoke) {
        if (!accountScope) return
        broadcastAll((socket) => {
          if (socket.winType !== 'main' || !socket.isInited) return
          if (socket.keyInfo?.accountId !== accountScope) return
          void invoke(getChannelClient(socket, channel))
        })
      },
      broadcastToAll(channel, invoke) {
        broadcastAll((socket) => {
          if (socket.winType !== 'main' || !socket.isInited) return
          void invoke(getChannelClient(socket, channel))
        })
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
      onClientConnected(listener) {
        const handler = () => {
          listener()
        }
        appEvent.on('clientConnected', handler)
        return () => {
          appEvent.off('clientConnected', handler)
        }
      },
    },
    extension: {
      getSetupConfig() {
        return {
          preloadPath: joinPath(__dirname, 'extension-preload.js'),
          proxy: { host: appState.proxy.host, port: appState.proxy.port },
          ghMirrorHosts: global.anylisten.config['extension.ghMirrorHosts'],
          allowRuntimeMirrorUpdate: false,
        }
      },
      async restartExtensionWorker(exposedFuncs) {
        await startExtensionServiceWorker(exposedFuncs as Koda.IPCExtension.MainIPCActions)
      },
      createIconPublicPath: (extDir, filePath) => createExtensionIconPublicPath(extDir, filePath),
      removeIconPublicPath: (filePath) => removeExtensionIconPublicPath(filePath),
      onLogOutput: handleExtensionLog,
      ui: {
        async showMessageBox(extId, options) {
          const opts = options as Koda.IPCCommon.MessageDialogOptions
          return boxTools.showBox('', extId, opts.modal === true, async (socket) => {
            return socket.remote.showMessageBox('', extId, opts)
          })
        },
        async showMessageBoxWithKey(key, extId, options) {
          return boxTools.showBox(key, extId, options.modal === true, async (socket) => {
            return socket.remote.showMessageBox(key, extId, options)
          })
        },
        closeMessageBox(key) {
          boxTools.closeBox(key)
        },
        async showInputBox(extId, options) {
          const opts = options as Omit<Koda.IPCCommon.InputDialogOptions, 'validateInput'>
          return boxTools.showBox('', extId, true, async (socket) => {
            return socket.remote.showInputBox('', extId, opts, undefined)
          })
        },
        async showInputBoxWithKey(key, extId, options, validateInput) {
          return boxTools.showBox(key, extId, true, async (socket) => {
            return socket.remote.showInputBox(key, extId, options, validateInput)
          })
        },
        async showOpenBox(extId, options) {
          const opts = options as Koda.IPCCommon.OpenDialogOptions
          return boxTools.showBox('', extId, true, async (socket) => {
            return socket.remote.showOpenBox('', extId, opts)
          })
        },
        async showOpenBoxWithKey(key, extId, options) {
          return boxTools.showBox(key, extId, true, async (socket) => {
            return socket.remote.showOpenBox(key, extId, options)
          })
        },
        async showSaveBox(extId, options) {
          const opts = options as Koda.IPCCommon.SaveDialogOptions
          return boxTools.showBox('', extId, true, async (socket) => {
            return socket.remote.showSaveBox('', extId, opts)
          })
        },
        async showSaveBoxWithKey(key, extId, options) {
          return boxTools.showBox(key, extId, true, async (socket) => {
            return socket.remote.showSaveBox(key, extId, options)
          })
        },
      },
    },
    logger: {
      info(...args) {
        logs.App.logcat.info(...args)
      },
      warn(...args) {
        logs.App.logcat.warn(...args)
        if (args.length > 0) appLog.warn(args[0], ...args.slice(1))
      },
      error(...args) {
        logs.App.logcat.error(...args)
        if (args.length > 0) appLog.error(args[0], ...args.slice(1))
      },
    },
  }
}

export const webHostAdapter = createWebHostAdapter()
