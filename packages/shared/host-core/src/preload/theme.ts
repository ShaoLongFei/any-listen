import type { PreloadRemoteChannels } from '.'

export const createClientTheme = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async getThemeSetting() {
      return remote.getThemeSetting()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
