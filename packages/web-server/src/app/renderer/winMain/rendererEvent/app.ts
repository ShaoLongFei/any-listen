import type { ServerSocketWinMain } from '../../../../modules/ipc/websocket'

export interface WebExposeAppDeps {
  setSystemMode: (isDark: boolean) => void
  getClientInfos: () => Koda.LoginDevice[]
  removeSession: (clientId: string) => void
}

// 仅 Web 端暴露给前端的方法 (WebHostRpc)
export const createExposeApp = (
  deps: WebExposeAppDeps
): Koda.IPC.WebHostRpcActions<ServerSocketWinMain> => {
  return {
    async setSystemThemeMode(_event, isDark) {
      deps.setSystemMode(isDark)
    },
    async getLoginDevices(event) {
      const accountId = event.keyInfo.accountId
      return {
        list: deps.getClientInfos().filter((item) => !item.accountId || item.accountId === accountId),
        currentId: event.keyInfo.clientId,
      }
    },
    async removeLoginDevice(event, id) {
      const target = deps.getClientInfos().find((item) => item.clientId === id)
      if (!target || (target.accountId && target.accountId !== event.keyInfo.accountId)) return
      deps.removeSession(id)
    },
  }
}
