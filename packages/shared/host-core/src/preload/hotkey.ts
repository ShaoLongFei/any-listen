import type { PreloadRemoteChannels } from '.'

export const createExposeHotkey = (client: AnyListen.IPC.ClientIPC) => {
  return {
    async hotKeyEnabled(_event, config) {
      return client.hotKeyEnabled(config)
    },
    async hotKeyConfigUpdated(_event, config) {
      return client.hotKeyConfigUpdated(config)
    },
  } satisfies Partial<AnyListen.IPC.ClientIPCActions<unknown>>
}

export const createClientHotkey = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async getHotKey() {
      return remote.getHotKey()
    },
    async hotkeyConfigAction(action) {
      return remote.hotkeyConfigAction(action)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
