import { extensionEvent, extensionState } from '@any-listen/host-core/modules'

import { sharedHostModules } from '@/app/sharedHostModules'

export const {
  initExtension,
  createExtensionExposeFuncs,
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
  getOnlineExtensionList,
  getOnlineExtensionDetail,
  getOnlineCategories,
  getOnlineTags,
  getExtensionList: getLocalExtensionList,
  restartExtensionHost,
  getExtensionErrorMessage,
  getResourceList,
  getNewVersionInfo,
  getExtensionLastLogs,
  clearExtensionLogs,
  getAllExtensionSettings,
  getExtensionConfigValues,
  updateExtensionSettings,
} = sharedHostModules.extension

export { extensionEvent, extensionState }
