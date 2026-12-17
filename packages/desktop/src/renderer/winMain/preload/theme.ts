import type { MainCall } from '.'

// 暴露给前端的方法
export const createClientTheme = (main: MainCall) => {
  return {
    async getThemeSetting() {
      return main.getThemeSetting()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
