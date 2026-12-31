import { generateId } from '@koda/common/utils'
import type { Message, TranslateValues } from '@koda/i18n'
import { removeFile } from '@koda/nodejs'

let platformEnv: {
  getSettings: () => Koda.AppSetting
  showMessageBox: (key: string, options: Koda.IPCCommon.MessageDialogOptions) => Promise<number>
  translate: (key: keyof Message, val?: TranslateValues) => string
  logger: Koda.Logger
}

export const initCommon = (options: typeof platformEnv) => {
  platformEnv = options
}

export const getSettings = (): Koda.AppSetting => {
  return platformEnv.getSettings()
}

export const showMessageBox = async (options: Koda.IPCCommon.MessageDialogOptions) => {
  return platformEnv.showMessageBox(generateId(), options)
}

export const t = (key: keyof Message, val?: TranslateValues) => {
  return platformEnv.translate(key, val)
}

export const logger: Koda.Logger = {
  debug(message, ...args) {
    platformEnv.logger.debug(message, ...args)
  },
  info: (message, ...args) => {
    platformEnv.logger.info(message, ...args)
  },
  warn: (message, ...args) => {
    platformEnv.logger.warn(message, ...args)
  },
  error: (message, ...args) => {
    platformEnv.logger.error(message, ...args)
  },
}

export const deleteFile = async (filePath: string) => {
  await removeFile(filePath)
}
