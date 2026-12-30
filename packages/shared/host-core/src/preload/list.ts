import type { PreloadRemoteChannels } from '.'

export const createExposeList = (client: AnyListen.IPC.ClientIPC) => {
  return {
    async listAction(_event, action) {
      return client.listAction(action)
    },
  } satisfies Partial<AnyListen.IPC.ClientIPCActions<unknown>>
}

export const createClientList = (channels: PreloadRemoteChannels) => {
  const list = channels.queueList ?? channels.remote
  return {
    async getAllUserLists() {
      return list.getAllUserLists()
    },
    async getListMusics(id) {
      return list.getListMusics(id)
    },
    async getListCover(listId) {
      return list.getListCover(listId)
    },
    async getMusicExistListIds(musicId) {
      return list.getMusicExistListIds(musicId)
    },
    async checkListExistMusic(listId, musicId) {
      return list.checkListExistMusic(listId, musicId)
    },
    async listAction(action) {
      return list.listAction(action)
    },
    async getListScrollPosition() {
      return list.getListScrollPosition()
    },
    async saveListScrollPosition(id, position) {
      return list.saveListScrollPosition(id, position)
    },
    async syncUserList(id) {
      return list.syncUserList(id)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
