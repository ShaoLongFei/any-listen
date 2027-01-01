import type { ExposeClientFunctions } from '.'

const DISABLED_EXTENSION_MSG = 'Forbidden: extension management is disabled on web-server'
const DISABLED_FS_MSG = 'Forbidden: fileSystemAction is disabled on web-server'

export const WEB_DISABLED_IPC_METHODS = [
  'downloadAndParseExtension',
  'installExtension',
  'updateExtension',
  'uninstallExtension',
  'enableExtension',
  'disableExtension',
  'startExtension',
  'restartExtension',
  'restartExtensionHost',
  'updateExtensionSettings',
  'fileSystemAction',
] as const

export const createWebDisabledHandlers = () => {
  const rejectExtension = async () => {
    throw new Error(DISABLED_EXTENSION_MSG)
  }
  const rejectFileSystem = async () => {
    throw new Error(DISABLED_FS_MSG)
  }

  return {
    downloadAndParseExtension: rejectExtension,
    installExtension: rejectExtension,
    updateExtension: rejectExtension,
    uninstallExtension: rejectExtension,
    enableExtension: rejectExtension,
    disableExtension: rejectExtension,
    startExtension: rejectExtension,
    restartExtension: rejectExtension,
    restartExtensionHost: rejectExtension,
    updateExtensionSettings: rejectExtension,
    fileSystemAction: rejectFileSystem,
  } satisfies Partial<ExposeClientFunctions>
}
