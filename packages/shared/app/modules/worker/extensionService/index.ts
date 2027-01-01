import { setGHMirrorHosts } from '@koda/nodejs/mirrorReuqest'
import { setProxyByHost } from '@koda/nodejs/request'

import { exposeWorker } from '../utils/worker'
import { registerErrorHandler } from './errorHandler'
import { extensionEvent } from './event'
import { executeCommand } from './extensionApis/command'
import { initI18n } from './i18n'
import { internalExtensionContextState } from './internalExtension/state'
import {
  disableExtension,
  downloadAndParseExtension,
  enableExtension,
  installExtension,
  loadLocalExtensions,
  restartExtension,
  startExtension,
  startExtensions,
  extensionReady,
  uninstallExtension,
  updateExtension,
  updateExtensionI18nMessages,
  updateExtensionList,
} from './manage'
import { getEnabledMusicUrlCandidates, resolveMusicUrlByScriptId } from './sourceResolver'
import {
  buildExtensionSettings,
  clearExtensionLogs,
  getExtensionConfigValues,
  getExtensionLastLogs,
  updateExtensionSettings,
  updateResourceListThrottle,
} from './shared'
import { extensionState } from './state'
import { resourceAction, updateI18nMessage, updateLocale } from './vm'

registerErrorHandler()

const extension = {
  downloadAndParseExtension,
  installExtension,
  loadLocalExtensions,
  startExtension,
  startExtensions,
  extensionReady,
  enableExtension,
  disableExtension,
  restartExtension,
  uninstallExtension,
  updateExtension,
  setExtensionState(state: {
    clientType: Koda.ClientType
    locale: Koda.Locale
    'proxy.host': string
    'proxy.port': string
    configFilePath: string
    extensionDir: string
    dataDir: string
    tempDir: string
    preloadScript: string
    onlineExtensionHost: string
    gHMirrorHosts: string
    enableDebug: boolean
  }) {
    extensionState.locale = state.locale
    extensionState.proxy.host = state['proxy.host']
    extensionState.proxy.port = state['proxy.port']
    extensionState.clientType = state.clientType
    extensionState.configFilePath = state.configFilePath
    extensionState.extensionDir = state.extensionDir
    extensionState.dataDir = state.dataDir
    extensionState.tempDir = state.tempDir
    extensionState.preloadScript = state.preloadScript
    extensionState.onlineExtensionHost = state.onlineExtensionHost
    extensionState.enableDebug = state.enableDebug

    setProxyByHost(state['proxy.host'], state['proxy.port'])
    setGHMirrorHosts(state.gHMirrorHosts)
    initI18n()
  },
  async updateLocale(locale: Koda.Locale) {
    extensionState.locale = locale
    extensionState.extensionSettings = null
    await updateExtensionI18nMessages()
    updateI18nMessage()
    updateLocale(locale)
    extensionEvent.localeChanged(locale)
  },
  updateProxy(host: string, port: string) {
    extensionState.proxy.host = host
    extensionState.proxy.port = port
    setProxyByHost(host, port)
  },
  updateOnlineExtensionListHost(host: string) {
    extensionState.onlineExtensionHost = host
  },
  updateGHMirrorHosts(host: string) {
    setGHMirrorHosts(host)
  },
  updateEnableDebug(enable: boolean) {
    extensionState.enableDebug = enable
  },
  async getOnlineExtensionList(_filter: Koda.IPCExtension.OnlineListFilterOptions) {
    return { list: [], total: 0, page: 1, limit: 0 }
  },
  async getOnlineCategories() {
    return []
  },
  async getOnlineTags() {
    return []
  },
  async getOnlineExtensionDetail(_id: string) {
    return null
  },
  getLocalExtensionList() {
    return extensionState.extensions
  },
  musicListAction(action: Koda.IPCList.ActionList) {
    extensionEvent.musicListAction(action)
  },
  playerEvent(event: Koda.IPCPlayer.PlayerEvent) {
    extensionEvent.playerEvent(event)
  },
  playListAction(action: Koda.IPCPlayer.PlayListAction) {
    extensionEvent.playListAction(action)
  },
  playHistoryListAction(action: Koda.IPCPlayer.PlayHistoryListAction) {
    extensionEvent.playHistoryListAction(action)
  },
  getResourceList() {
    return extensionState.resourceList
  },
  /** Candidates for source racing; only enabled and loaded extensions are returned. */
  async getEnabledMusicUrlCandidates() {
    await extensionReady()
    return getEnabledMusicUrlCandidates()
  },
  /** Resolve one source by `<extensionId>:<resourceId>` and preserve its raw URL. */
  async resolveMusicUrlByScriptId(params: {
    scriptId: string
    musicInfo: Koda.Music.MusicInfoOnline
    quality?: Koda.Music.Quality
    type?: Koda.Music.FileType
  }) {
    await extensionReady()
    return resolveMusicUrlByScriptId(params)
  },
  getNewVersionInfo() {
    return extensionState.newExtensionVersions
  },
  async getExtensionLastLogs(extId?: string) {
    return getExtensionLastLogs(extId)
  },
  async clearExtensionLogs(extId?: string) {
    await clearExtensionLogs(extId)
  },
  async getAllExtensionSettings() {
    return buildExtensionSettings()
  },
  async getExtensionConfigValues(extId: string, fields: string[]) {
    return getExtensionConfigValues(extId, fields)
  },
  async updateExtensionSettings(extId: string, config: Record<string, unknown>) {
    await updateExtensionSettings(extId, config)
  },
  // async resourceAction(extId: string, config: Record<string, unknown>) {
  //   await updateExtensionSettings(extId, config)
  // },
  async resourceAction<T extends keyof Koda.IPCExtension.ResourceAction>(
    action: T,
    params: Parameters<Koda.IPCExtension.ResourceAction[T]>[0]
  ): Promise<Awaited<ReturnType<Koda.IPCExtension.ResourceAction[T]>>> {
    await extensionReady()
    const context = internalExtensionContextState.contexts.get(params.extensionId)
    if (context) return context.context.resourceAction!(action, params)
    return resourceAction(action, params)
  },
  async executeCommand(commandName: string, args: any[]) {
    return executeCommand(commandName, args)
  },
  // clientConnected(id: string) {
  //   extensionEvent.clientConnected(id)
  // },
  // clientDisconnected(id: string) {
  //   extensionEvent.clientDisconnected(id)
  // },
} as const

void exposeWorker<
  Koda.IPCExtension.MainIPCActions & {
    inited: () => void
  }
>(extension).then(({ remote }) => {
  extensionState.remoteFuncs = remote
  // console.log('object', remote.ini())
  extensionEvent.on('extensionEvent', (action: Koda.IPCExtension.EventExtension) => {
    void remote.onExtensionEvent(action)
  })
  extensionEvent.on('loaded', () => {
    updateResourceListThrottle()
  })
  extensionEvent.on('stopped', () => {
    updateResourceListThrottle()
  })
  extensionEvent.on('listAdd', () => {
    extensionState.extensionSettings = null
  })
  extensionEvent.on('listRemove', () => {
    extensionState.extensionSettings = null
  })
  extensionEvent.on('listSet', () => {
    extensionState.extensionSettings = null
  })
  extensionEvent.on('listUpdate', () => {
    extensionState.extensionSettings = null
  })
  extensionEvent.on('trustListUpdated', () => {
    void updateExtensionList()
  })

  remote.inited()
})

// console.log('extension host running')
export type workerExtensionServiceTypes = typeof extension
