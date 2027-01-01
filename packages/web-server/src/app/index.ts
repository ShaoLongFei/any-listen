import './shared/error'
import { appState, initAppEnv, initAppSettings, sendInitedEvent } from '@/app/app'

import { initI18n } from './i18n'
import { initModules } from './modules'
import { initRenderers } from './renderer'
import { startCommonWorkers, startExtensionServiceWorker } from './worker'

// let isInited = false
// 初始化应用
export const initApp = async () => {
  await initAppEnv()
  await startCommonWorkers(appState.dataPath)
  await initAppSettings()
  initI18n()
  void startExtensionServiceWorker()
  await initModules()
  await initRenderers()

  sendInitedEvent()
}
