import { extensionEvent as defaultExtensionEvent } from '@any-listen/app/modules/extension'
import { logs } from '@any-listen/app/modules/logs'
import {
  getAllUserLists as defaultGetAllUserLists,
  getListMusics as defaultGetListMusics,
  sendMusicListAction as defaultSendMusicListAction,
} from '@any-listen/app/modules/musicList'
import type { playerEvent as defaultPlayerEvent } from '@any-listen/app/modules/player'
import {
  checkProxyCache as defaultCheckProxyCache,
  createProxy as defaultCreateProxy,
  writeProxyCache as defaultWriteProxyCache,
} from '@any-listen/app/modules/proxyServer'
import type { Options } from '@any-listen/nodejs/request'
import { createProxyCallback as defaultCreateProxyCallback } from 'message2call'

import type { HostAdapter } from '../../adapter'

export interface ExtensionExposeFuncsDeps {
  getPlayInfo: () => Promise<AnyListen.IPCPlayer.PlayInfo>
  playerEvent: Pick<typeof defaultPlayerEvent, 'playerAction' | 'playListAction' | 'playHistoryListAction'>
  extensionEvent?: Pick<typeof defaultExtensionEvent, 'extensionEvent'>
  getAllUserLists?: typeof defaultGetAllUserLists
  getListMusics?: typeof defaultGetListMusics
  sendMusicListAction?: typeof defaultSendMusicListAction
  createProxy?: typeof defaultCreateProxy
  checkProxyCache?: typeof defaultCheckProxyCache
  writeProxyCache?: typeof defaultWriteProxyCache
  createProxyCallback?: typeof defaultCreateProxyCallback
  logger?: AnyListen.IPCExtension.MainIPCActions['logger']
}

/**
 * 构造暴露给扩展进程调用的宿主方法，统一 Web 与 Desktop 扩展桥接实现。
 */
export const createExtensionExposeFuncs = (
  host: HostAdapter,
  deps: ExtensionExposeFuncsDeps
): AnyListen.IPCExtension.MainIPCActions => {
  const extensionEvent = deps.extensionEvent ?? defaultExtensionEvent
  const getAllUserLists = deps.getAllUserLists ?? defaultGetAllUserLists
  const getListMusics = deps.getListMusics ?? defaultGetListMusics
  const sendMusicListAction = deps.sendMusicListAction ?? defaultSendMusicListAction
  const createProxy = deps.createProxy ?? defaultCreateProxy
  const checkProxyCache = deps.checkProxyCache ?? defaultCheckProxyCache
  const writeProxyCache = deps.writeProxyCache ?? defaultWriteProxyCache
  const createProxyCallback = deps.createProxyCallback ?? defaultCreateProxyCallback
  const logger = deps.logger ?? logs.ExtensionService.logcat

  const warnMissingKeyedDialog = (method: string, key: string, dropsValidateInput = false) => {
    const dropped: string[] = []
    if (key) dropped.push('key')
    if (dropsValidateInput) dropped.push('validateInput')
    if (!dropped.length) return
    host.logger.warn(
      `[host-core/extension] host.extension.ui.${method} is not implemented; falling back to unkeyed dialog and dropping ${dropped.join(' and ')}`
    )
  }

  return {
    async onExtensionEvent(action) {
      extensionEvent.extensionEvent(action)
    },
    async createProxyUrl(url, options, enabledCache) {
      return createProxy(url, options as Options, enabledCache)
    },
    async checkProxyCache(url) {
      return checkProxyCache(url)
    },
    async writeProxyCache(fileName, data) {
      return writeProxyCache(fileName, data)
    },

    async getPlayInfo() {
      return deps.getPlayInfo()
    },
    async playerAction(action) {
      deps.playerEvent.playerAction(action)
    },
    async playListAction(action) {
      await deps.playerEvent.playListAction(action)
    },
    async playHistoryListAction(action) {
      await deps.playerEvent.playHistoryListAction(action)
    },

    async getAllUserLists() {
      return getAllUserLists()
    },
    async getListMusics(listId) {
      return getListMusics(listId)
    },
    async musicListAction(action) {
      await sendMusicListAction(action)
    },

    async createExtensionIconPublicPath(extDir, filePath) {
      if (host.extension.createIconPublicPath) {
        return host.extension.createIconPublicPath(extDir, filePath)
      }
      return filePath
    },
    async removeExtensionIconPublicPath(filePath) {
      if (host.extension.removeIconPublicPath) {
        await host.extension.removeIconPublicPath(filePath)
      }
    },

    async showMessageBox(key, extId, options) {
      if (host.extension.ui.showMessageBoxWithKey) {
        return host.extension.ui.showMessageBoxWithKey(key, extId, options)
      }
      warnMissingKeyedDialog('showMessageBoxWithKey', key)
      return (await host.extension.ui.showMessageBox(extId, options)) as number
    },
    async showInputBox(key, extId, options, _validateInput) {
      if (host.extension.ui.showInputBoxWithKey) {
        const validateInput = _validateInput ? createProxyCallback(_validateInput) : undefined
        try {
          return await host.extension.ui.showInputBoxWithKey(key, extId, options, validateInput)
        } finally {
          validateInput?.releaseProxy()
        }
      }
      warnMissingKeyedDialog('showInputBoxWithKey', key, Boolean(_validateInput))
      return (await host.extension.ui.showInputBox(extId, options)) as string
    },
    async showOpenBox(key, extId, options) {
      if (host.extension.ui.showOpenBoxWithKey) {
        return host.extension.ui.showOpenBoxWithKey(key, extId, options)
      }
      warnMissingKeyedDialog('showOpenBoxWithKey', key)
      return (await host.extension.ui.showOpenBox(extId, options)) as string[]
    },
    async showSaveBox(key, extId, options) {
      if (host.extension.ui.showSaveBoxWithKey) {
        return host.extension.ui.showSaveBoxWithKey(key, extId, options)
      }
      warnMissingKeyedDialog('showSaveBoxWithKey', key)
      return (await host.extension.ui.showSaveBox(extId, options)) as string
    },
    async closeMessageBox(key) {
      host.extension.ui.closeMessageBox(key)
    },

    logger,
  }
}
