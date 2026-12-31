import fs from 'node:fs'

import { LOG_NAMES } from '@koda/common/constants'
import { logFormat } from '@koda/common/tools'
import { dateFormat } from '@koda/common/utils'
import { checkAndCreateDir, checkFile, joinPath } from '@koda/nodejs'
import { createSimpleLogcat, readLastLines } from '@koda/nodejs/logs'

import { appLogEvent } from './event'

const createLogcat = (logType: Koda.LogType) => {
  let log: ((message: string) => void) | null = null
  const cache: string[] = []
  const sendLog = (type: Koda.Extension.LogInfo['type'], messages: unknown[]) => {
    const info: Koda.LogInfo = {
      type,
      timestamp: Date.now(),
      logType,
      message: messages
        .map((m) => (typeof m == 'string' ? m : m instanceof Error ? (m.stack ?? m.message) : JSON.stringify(m)))
        .join(' '),
    }
    if (import.meta.env.DEV && type !== 'debug' && type !== 'info') {
      console.log(`[${logType} ${dateFormat(info.timestamp)} ${info.type.toUpperCase()}] ${info.message}`)
    }
    const msg = logFormat(info)
    if (log) {
      log(msg)
    } else {
      cache.push(msg)
    }
    appLogEvent.logOutput(logType, msg)
  }
  let logPath = ''
  let logName = ''

  return {
    init: async (path: string, name: string) => {
      logPath = path
      logName = name
      log = await createSimpleLogcat(logPath, logName)
      if (cache.length > 0) {
        cache.forEach(log)
        cache.length = 0
      }
    },
    logcat: {
      log(...args: unknown[]) {
        sendLog('info', args)
      },
      debug(...args: unknown[]) {
        sendLog('debug', args)
      },
      info(...args: unknown[]) {
        sendLog('info', args)
      },
      warn(...args: unknown[]) {
        sendLog('warn', args)
      },
      error(...args: unknown[]) {
        sendLog('error', args)
      },
    },
    getLogs: async () => {
      if (!logPath) return ''
      return readLastLines(joinPath(logPath, logName), 200)
    },
    clearLog: async () => {
      if (!logPath) return
      const logFile = joinPath(logPath, logName)
      if (await checkFile(logFile)) {
        await fs.promises.writeFile(logFile, '')
      }
      log = await createSimpleLogcat(logPath, logName)
    },
  }
}
export const logs: Record<Koda.LogType, ReturnType<typeof createLogcat>> = {
  App: createLogcat('App'),
  ExtensionService: createLogcat('ExtensionService'),
  ProxyService: createLogcat('ProxyService'),
}
export const initAppLog = async (dataPath: string) => {
  const logPath = joinPath(dataPath, LOG_NAMES.LOG_DIR)
  await checkAndCreateDir(logPath)
  await logs.App.init(logPath, LOG_NAMES.APP)
  await logs.ExtensionService.init(logPath, LOG_NAMES.EXTENSION_SERVICE)
  await logs.ProxyService.init(logPath, LOG_NAMES.PROXY)
}

export { appLogEvent } from './event'
