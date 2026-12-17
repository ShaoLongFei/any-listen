import type { IPCSocket } from '@/preload/ws'

// 暴露给前端的方法
export const createClientTheme = (ipcSocket: IPCSocket) => {
  return {
    async getThemeSetting() {
      return ipcSocket.remote.getThemeSetting()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
