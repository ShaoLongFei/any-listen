import { setSystemMode } from '@/app/app'
import { socketEvent } from '@/modules/ipc/event'
import { getClientInfos } from '@/shared/data'

import type { ExposeClientFunctions } from '.'

// 仅 Web 端暴露给前端的方法
export const createExposeApp = () => {
  return {
    async setSystemThemeMode(event, isDark) {
      setSystemMode(isDark)
    },
    async fileSystemAction() {
      throw new Error('Forbidden: fileSystemAction is disabled on web-server')
    },
    async getLoginDevices(event) {
      const accountId = event.keyInfo.accountId
      return {
        list: getClientInfos().filter((item) => !item.accountId || item.accountId === accountId),
        currentId: event.keyInfo.clientId,
      }
    },
    async removeLoginDevice(event, id) {
      const target = getClientInfos().find((item) => item.clientId === id)
      if (!target || (target.accountId && target.accountId !== event.keyInfo.accountId)) return
      socketEvent.remove_session(id)
    },
  } satisfies Partial<ExposeClientFunctions>
}
