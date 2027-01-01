import { initCommon } from '@koda/app/common'
import { setAccountScopeProvider } from '@koda/app/common/accountScope'
import { initDeviceId } from '@koda/app/common/deviceId'
import { setDBAccountResolver } from '@koda/app/modules/worker/utils'
import { DEFAULT_LANG } from '@koda/common/constants'
import { parseEnvParams } from '@koda/nodejs/env'

import { setProxyByHost } from '@/app/shared/request'
import { getCurrentAccountId, runWithAccountContext } from '@/app/shared/accountContext'
import { ensureAccountStoresHydrated } from '@/app/shared/store'
import { socketEvent } from '@/modules/ipc/event'
import { logger } from '@/shared/log4js'
import { checkAndCreateDir, removePath } from '@/shared/utils'

import { version } from '../../../package.json' with { type: 'json' }
import { i18n } from '../i18n'
import { boxTools } from '../modules/extension/clientTools'
import { getCurrentStoredSetting, initAppSetting, saveSetting } from './data'
import { appEvent } from './event'
import { appState } from './state'

const initState = () => {
  const envParams = parseEnvParams<Koda.CmdParams>()
  appState.envParams = {
    cmdParams: envParams.cmdParams,
  }
  appState.version.version = version
  appState.version.commit = __GIT_COMMIT__ || ''
  appState.version.commitDate = __GIT_COMMIT_DATE__ ? new Date(__GIT_COMMIT_DATE__).getTime() : 0
}

const setUserDataPath = async () => {
  appState.dataPath = `${global.anylisten.dataPath}/app`
  appState.cacheDataPath = `${global.anylisten.dataPath}/cache`
  appState.tempDataPath = `${global.anylisten.dataPath}/temp`
  checkAndCreateDir(appState.dataPath)
  checkAndCreateDir(appState.cacheDataPath)
  await removePath(appState.tempDataPath).catch(() => {})
  checkAndCreateDir(appState.tempDataPath)
}

const listenerAppEvent = () => {
  const handleProxyChange = () => {
    let host: string
    let port: string
    if (appState.appSetting['network.proxy.enable'] && appState.appSetting['network.proxy.host']) {
      host = appState.appSetting['network.proxy.host']
      port = String(appState.appSetting['network.proxy.port'] ?? 80)
    } else if (typeof appState.envParams.cmdParams['proxy-server'] == 'string') {
      const [_host, _port] = appState.envParams.cmdParams['proxy-server'].split(':')
      host = _host
      port = _port || '80'
    } else {
      host = ''
      port = ''
    }
    if (appState.proxy.host == host && appState.proxy.port == port) return
    appState.proxy.host = host
    appState.proxy.port = port
    appEvent.proxy_changed(host, port)
  }
  appEvent.on('updated_config', (keys, setting) => {
    if (keys.includes('common.langId')) {
      appEvent.locale_change(setting['common.langId'] ?? DEFAULT_LANG)
    }
    if (
      keys.includes('network.proxy.enable') ||
      (appState.appSetting['network.proxy.enable'] && keys.some((k) => k.includes('network.proxy.')))
    ) {
      // TODO remove proxy to config file
      handleProxyChange()
    }
  })
  appEvent.on('inited', () => {
    handleProxyChange()
  })
  appEvent.on('proxy_changed', (host, port) => {
    setProxyByHost(host, port)
  })
  socketEvent.on('new_socket_inited', (socket) => {
    setImmediate(() => {
      void ensureAccountStoresHydrated(socket.keyInfo.accountId).finally(() => {
        runWithAccountContext(socket.keyInfo.accountId, () => {
          appEvent.clientConnected(socket)
        })
      })
    })
  })
}

export const getAppSetting = (): Koda.AppSetting => {
  return getCurrentStoredSetting()
}

export const initAppEnv = async () => {
  setAccountScopeProvider({
    getScope: getCurrentAccountId,
    runInScope: runWithAccountContext,
  })
  setDBAccountResolver(getCurrentAccountId)
  initState()
  await setUserDataPath()
  appState.machineId = await initDeviceId(appState.dataPath)
  listenerAppEvent()
  initCommon({
    getSettings: () => getAppSetting(),
    showMessageBox: async (key, options) => {
      return boxTools.showBox(key, '', options.modal === true, async (socket) => {
        return socket.remote.showMessageBox(key, '', options)
      })
    },
    translate: (key, val) => i18n.t(key, val),
    logger,
  })
}

export const initAppSettings = async () => {
  appState.appSetting = (await initAppSetting()).setting
}

/**
 * 更新配置
 * @param setting 新设置
 */
export const updateSetting = (setting: Partial<Koda.AppSetting>) => {
  const { setting: newSetting, updatedSettingKeys, updatedSetting } = saveSetting(setting)
  if (!getCurrentAccountId()) appState.appSetting = newSetting
  if (!updatedSettingKeys.length) return
  appEvent.updated_config(updatedSettingKeys, updatedSetting)
}

export const sendInitedEvent = () => {
  appEvent.inited()
}

export const setSystemMode = (shouldUseDarkColors: boolean) => {
  if (appState.shouldUseDarkColors == shouldUseDarkColors) return
  appState.shouldUseDarkColors = shouldUseDarkColors
  appEvent.system_theme_change(shouldUseDarkColors)
}

export * as appActions from './actions'

export { appEvent } from './event'
export { appState } from './state'
