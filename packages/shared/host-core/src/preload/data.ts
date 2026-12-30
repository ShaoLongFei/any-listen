import type { PreloadRemoteChannels } from '.'

export const createClientData = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  const player = channels.queuePlayer ?? remote
  return {
    async getLastStartInfo() {
      return remote.getLastStartInfo()
    },
    async saveLastStartInfo() {
      return remote.saveLastStartInfo()
    },
    async getPlayInfo() {
      return player.getPlayInfo()
    },
    async getListPrevSelectId() {
      return remote.getListPrevSelectId()
    },
    async saveListPrevSelectId(id) {
      return remote.saveListPrevSelectId(id)
    },
    async getSearchHistoryList() {
      return remote.getSearchHistoryList()
    },
    async saveSearchHistoryList(list) {
      return remote.saveSearchHistoryList(list)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
