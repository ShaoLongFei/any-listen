import { commandEvent as defaultCommandEvent } from '@any-listen/app/modules/command/event'
import {
  extensionEvent as defaultExtensionEvent,
  extensionState as defaultExtensionState,
  initExtensionModule as defaultInitExtensionModule,
} from '@any-listen/app/modules/extension'
import { musicListEvent as defaultMusicListEvent } from '@any-listen/app/modules/musicList'
import type { playerEvent as defaultPlayerEvent } from '@any-listen/app/modules/player'
import { DEFAULT_LANG, EXTENSION, STORE_NAMES } from '@any-listen/common/constants'
import {
  checkAndCreateDir as defaultCheckAndCreateDir,
  joinPath,
  readFile as defaultReadFile,
} from '@any-listen/nodejs'

import type { HostAdapter } from '../../adapter'
import { createExtensionExposeFuncs, type ExtensionExposeFuncsDeps } from './exposeFuncs'

export interface ExtensionModuleDeps extends Omit<ExtensionExposeFuncsDeps, 'getPlayInfo' | 'playerEvent' | 'extensionEvent'> {
  playerEvent: Pick<typeof defaultPlayerEvent, 'on' | 'off' | 'playerAction' | 'playListAction' | 'playHistoryListAction'>
  getPlayInfo?: () => Promise<AnyListen.IPCPlayer.PlayInfo>
  musicListEvent?: Pick<typeof defaultMusicListEvent, 'on' | 'off'>
  commandEvent?: Pick<typeof defaultCommandEvent, 'register'>
  extensionEvent?: typeof defaultExtensionEvent
  extensionState?: typeof defaultExtensionState
  initExtensionModule?: typeof defaultInitExtensionModule
  checkAndCreateDir?: typeof defaultCheckAndCreateDir
  readFile?: typeof defaultReadFile
}

export const createExtensionModule = (host: HostAdapter, deps: ExtensionModuleDeps) => {
  const extensionEvent = deps.extensionEvent ?? defaultExtensionEvent
  const extensionState = deps.extensionState ?? defaultExtensionState
  const initExtensionModuleFn = deps.initExtensionModule ?? defaultInitExtensionModule
  const musicListEvent = deps.musicListEvent ?? defaultMusicListEvent
  const commandEvent = deps.commandEvent ?? defaultCommandEvent
  const checkAndCreateDirFn = deps.checkAndCreateDir ?? defaultCheckAndCreateDir
  const readFileFn = deps.readFile ?? defaultReadFile

  const getPlayInfoFallback = async (): Promise<AnyListen.IPCPlayer.PlayInfo> => {
    throw new Error('ExtensionModule: getPlayInfo dependency is required')
  }

  const createExposeFuncs = (overrides?: Partial<ExtensionExposeFuncsDeps>) => {
    return createExtensionExposeFuncs(host, {
      getPlayInfo: overrides?.getPlayInfo ?? deps.getPlayInfo ?? getPlayInfoFallback,
      playerEvent: overrides?.playerEvent ?? deps.playerEvent,
      extensionEvent: overrides?.extensionEvent ?? extensionEvent,
      getAllUserLists: overrides?.getAllUserLists ?? deps.getAllUserLists,
      getListMusics: overrides?.getListMusics ?? deps.getListMusics,
      sendMusicListAction: overrides?.sendMusicListAction ?? deps.sendMusicListAction,
      createProxy: overrides?.createProxy ?? deps.createProxy,
      checkProxyCache: overrides?.checkProxyCache ?? deps.checkProxyCache,
      writeProxyCache: overrides?.writeProxyCache ?? deps.writeProxyCache,
      createProxyCallback: overrides?.createProxyCallback ?? deps.createProxyCallback,
      logger: overrides?.logger ?? deps.logger,
    })
  }

  const setupExtension = async () => {
    const config = host.extension.getSetupConfig()
    const setting = host.getSetting()
    const proxy = config.proxy ?? { host: '', port: '' }
    const preloadScript = (await readFileFn(config.preloadPath)).toString()
    const gHMirrorHosts =
      config.ghMirrorHosts !== undefined
        ? config.ghMirrorHosts.join('\n')
        : (setting['extension.ghMirrorHosts'] ?? '')

    await host.workers.extensionService.setExtensionState({
      locale: setting['common.langId'] ?? DEFAULT_LANG,
      'proxy.host': proxy.host,
      'proxy.port': proxy.port,
      clientType: host.kind,
      configFilePath: joinPath(extensionState.extensionDir, EXTENSION.configFileName),
      extensionDir: joinPath(extensionState.extensionDir, EXTENSION.extDirName),
      tempDir: joinPath(extensionState.extensionDir, EXTENSION.tempDirName),
      dataDir: joinPath(extensionState.extensionDir, EXTENSION.dataDirName),
      preloadScript,
      onlineExtensionHost: setting['extension.onlineExtensionHost'],
      gHMirrorHosts,
      enableDebug: setting['common.enableDebug'],
    })
    await initExtensionModuleFn()
    await host.workers.extensionService.loadLocalExtensions()
    await host.workers.extensionService.startExtensions()
    extensionEvent.setup(host.workers.extensionService)
  }

  const initExtension = async (): Promise<() => void> => {
    extensionState.extensionDir = joinPath(host.getDataPath(), STORE_NAMES.EXTENSION)
    await checkAndCreateDirFn(extensionState.extensionDir)
    await setupExtension()

    let disposed = false

    const handleExtensionEvent = (event: AnyListen.IPCExtension.EventExtension) => {
      if (event.action === 'logOutput') {
        host.extension.onLogOutput?.(event.data)
      }
    }

    const handlePlayerEvent = (event: AnyListen.IPCPlayer.PlayerEvent) => {
      try {
        void host.workers.extensionService.playerEvent(event)
      } catch {}
    }

    const handlePlayListAction = async (action: AnyListen.IPCPlayer.PlayListAction) => {
      try {
        void host.workers.extensionService.playListAction(action)
      } catch {}
    }

    const handlePlayHistoryListAction = async (action: AnyListen.IPCPlayer.PlayHistoryListAction) => {
      try {
        void host.workers.extensionService.playHistoryListAction(action)
      } catch {}
    }

    const handleMusicListAction = async (action: AnyListen.IPCList.ActionList) => {
      try {
        void host.workers.extensionService.musicListAction(action)
      } catch {}
    }

    extensionEvent.on('extensionEvent', handleExtensionEvent)

    host.events.onConfigUpdated((keys, setting) => {
      if (disposed) return
      if (keys.includes('extension.onlineExtensionHost')) {
        try {
          void host.workers.extensionService.updateOnlineExtensionListHost(setting['extension.onlineExtensionHost']!)
        } catch {}
      }
      if (keys.includes('extension.ghMirrorHosts') && host.extension.getSetupConfig().allowRuntimeMirrorUpdate) {
        try {
          void host.workers.extensionService.updateGHMirrorHosts(setting['extension.ghMirrorHosts']!)
        } catch {}
      }
      if (keys.includes('common.enableDebug')) {
        try {
          void host.workers.extensionService.updateEnableDebug(setting['common.enableDebug']!)
        } catch {}
      }
    })
    host.events.onLocaleChanged((locale) => {
      if (disposed) return
      try {
        void host.workers.extensionService.updateLocale(locale)
      } catch {}
    })
    host.events.onProxyChanged((proxy) => {
      if (disposed) return
      try {
        void host.workers.extensionService.updateProxy(proxy.host, proxy.port)
      } catch {}
    })

    deps.playerEvent.on('playerEvent', handlePlayerEvent)
    deps.playerEvent.on('playListAction', handlePlayListAction)
    deps.playerEvent.on('playHistoryListAction', handlePlayHistoryListAction)
    musicListEvent.on('listAction', handleMusicListAction)

    const unregisterCommand = commandEvent.register('extensionCommand', async (command, ...args) => {
      return host.workers.extensionService.executeCommand(command, args)
    })

    return () => {
      disposed = true
      extensionEvent.off('extensionEvent', handleExtensionEvent)
      deps.playerEvent.off('playerEvent', handlePlayerEvent)
      deps.playerEvent.off('playListAction', handlePlayListAction)
      deps.playerEvent.off('playHistoryListAction', handlePlayHistoryListAction)
      musicListEvent.off('listAction', handleMusicListAction)
      unregisterCommand()
    }
  }

  const restartExtensionHost = async () => {
    await host.extension.restartExtensionWorker(createExposeFuncs())
    await setupExtension()
  }

  const loadLocalExtensions = async () => {
    return host.workers.extensionService.loadLocalExtensions()
  }

  const startExtensions = async () => {
    return host.workers.extensionService.startExtensions()
  }

  const downloadAndParseExtension = async (
    url: string,
    manifest?: AnyListen.IPCExtension.RemoteOnlineListItem | AnyListen.IPCExtension.RemoteOnlineDetail
  ) => {
    return host.workers.extensionService.downloadAndParseExtension(url, manifest)
  }

  const installExtension = async (tempExtension: AnyListen.Extension.Extension) => {
    return host.workers.extensionService.installExtension(tempExtension)
  }

  const updateExtension = async (extension: AnyListen.Extension.Extension) => {
    return host.workers.extensionService.updateExtension(extension)
  }

  const startExtension = async (id: string) => {
    return host.workers.extensionService.startExtension(id)
  }

  const enableExtension = async (id: string) => {
    return host.workers.extensionService.enableExtension(id)
  }

  const disableExtension = async (id: string) => {
    return host.workers.extensionService.disableExtension(id)
  }

  const restartExtension = async (id: string) => {
    return host.workers.extensionService.restartExtension(id)
  }

  const uninstallExtension = async (id: string) => {
    return host.workers.extensionService.uninstallExtension(id)
  }

  const getExtensionList = async () => {
    return host.workers.extensionService.getLocalExtensionList()
  }

  const getExtensionErrorMessage = async () => {
    return extensionState.crashMessage
  }

  const getOnlineExtensionList = async (filter: AnyListen.IPCExtension.OnlineListFilterOptions) => {
    return host.workers.extensionService.getOnlineExtensionList(filter)
  }

  const getOnlineExtensionDetail = async (id: string) => {
    return host.workers.extensionService.getOnlineExtensionDetail(id)
  }

  const getOnlineCategories = async () => {
    return host.workers.extensionService.getOnlineCategories()
  }

  const getOnlineTags = async () => {
    return host.workers.extensionService.getOnlineTags()
  }

  const getResourceList = async () => {
    return host.workers.extensionService.getResourceList()
  }

  const getNewVersionInfo = async () => {
    return host.workers.extensionService.getNewVersionInfo()
  }

  const getExtensionLastLogs = async (id?: string) => {
    return host.workers.extensionService.getExtensionLastLogs(id)
  }

  const clearExtensionLogs = async (id?: string) => {
    return host.workers.extensionService.clearExtensionLogs(id)
  }

  const getAllExtensionSettings = async () => {
    return host.workers.extensionService.getAllExtensionSettings()
  }

  const getExtensionConfigValues = async (extId: string, fields: string[]) => {
    return host.workers.extensionService.getExtensionConfigValues(extId, fields)
  }

  const updateExtensionSettings = async (extId: string, config: Record<string, unknown>) => {
    return host.workers.extensionService.updateExtensionSettings(extId, config)
  }

  const executeCommand = async (commandName: string, args: unknown[]) => {
    return host.workers.extensionService.executeCommand(commandName, args)
  }

  return {
    initExtension,
    createExtensionExposeFuncs: createExposeFuncs,
    restartExtensionHost,
    loadLocalExtensions,
    startExtensions,
    downloadAndParseExtension,
    installExtension,
    updateExtension,
    startExtension,
    enableExtension,
    disableExtension,
    restartExtension,
    uninstallExtension,
    getExtensionList,
    getExtensionErrorMessage,
    getOnlineExtensionList,
    getOnlineExtensionDetail,
    getOnlineCategories,
    getOnlineTags,
    getResourceList,
    getNewVersionInfo,
    getExtensionLastLogs,
    clearExtensionLogs,
    getAllExtensionSettings,
    getExtensionConfigValues,
    updateExtensionSettings,
    executeCommand,
  }
}

export { createExtensionExposeFuncs }
export type { ExtensionExposeFuncsDeps }
export { defaultExtensionEvent as extensionEvent, defaultExtensionState as extensionState }
