import { clearCache, deleteResourceCacheItem, getCacheSize, getResourceCacheDetail } from '@any-listen/app/cache'
import { logs } from '@any-listen/app/modules/logs'
import { proxyServerState } from '@any-listen/app/modules/proxyServer/state'

import { appState, updateSetting } from '@/app'
import { quit } from '@/app/actions'
import { executeCommand } from '@/modules/command'
import { clipboardReadText, clipboardWriteText, exitApp, openDirInExplorer, openUrl } from '@/shared/electron'
import { getFonts } from '@/shared/fontManage'

import type { ExposeFunctions } from '.'
import { winMainEvent } from '../event'
import {
  clearCache as clearAppCache,
  closeWindow,
  getCacheSize as getAppCacheSize,
  minimize,
  setFullScreen,
  showOpenDialog,
  showSaveDialog,
  toggleDevTools,
} from '../main'

// 暴露给前端的方法
export const createExposeApp = () => {
  return {
    async getAppInfo(event) {
      return {
        machineId: appState.machineId,
        proxyServerHost: proxyServerState.proxyHost,
      }
    },
    async getSetting(event) {
      return appState.appSetting
    },
    async setSetting(event, setting) {
      updateSetting(setting)
    },
    async inited() {
      winMainEvent.inited()
    },
    async minWindow() {
      minimize()
    },
    async closeWindow(event, isForce) {
      if (isForce) {
        exitApp(0)
        return
      }
      closeWindow()
    },
    async exitApp(event) {
      quit()
    },
    async fullscreenWindow(event, isFull) {
      setFullScreen(isFull)
    },

    async showOpenDialog(event, opts) {
      return showOpenDialog(opts)
    },
    async showSaveDialog(event, opts) {
      return showSaveDialog(opts)
    },
    async openDirInExplorer(event, path) {
      openDirInExplorer(path)
    },
    async clipboardReadText() {
      return clipboardReadText()
    },
    async clipboardWriteText(event, text) {
      clipboardWriteText(text)
    },
    async openDevTools(event) {
      toggleDevTools()
    },
    async openUrl(event, url) {
      return openUrl(url)
    },
    async getCurrentVersionInfo() {
      return appState.version
    },
    async getSystemFonts(event) {
      return getFonts()
    },
    async getCacheSize() {
      const sizes = await Promise.all([getAppCacheSize(), getCacheSize()])
      return sizes.reduce((a, b) => a + b, 0)
    },
    async getResourceCacheDetail() {
      const [browserSize, detail] = await Promise.all([getAppCacheSize(), getResourceCacheDetail()])
      return {
        ...detail,
        totalSize: detail.totalSize + browserSize,
        legacySize: detail.legacySize + browserSize,
      }
    },
    async deleteResourceCacheItem(event, key) {
      return deleteResourceCacheItem(key)
    },
    async clearCache() {
      await Promise.all([clearAppCache(), clearCache()])
    },
    async getAppLogs(event, type) {
      return logs[type].getLogs()
    },
    async clearAppLog(event, type) {
      await logs[type].clearLog()
    },
    async executeCommand(event, commandName, args) {
      return executeCommand(commandName, ...args)
    },
  } satisfies Partial<ExposeFunctions>
}
