import type { PreloadRemoteChannels } from '.'

export const createExposeDislike = (client: Koda.IPC.ClientIPC) => {
  return {
    async dislikeAction(_event, action) {
      return client.dislikeAction(action)
    },
  } satisfies Partial<Koda.IPC.ClientIPCActions<unknown>>
}

export const createClientDislike = (channels: PreloadRemoteChannels) => {
  const dislike = channels.queueDislike ?? channels.remote
  return {
    async getDislikeInfo() {
      return dislike.getDislikeInfo()
    },
    async dislikeAction(action) {
      return dislike.dislikeAction(action)
    },
  } satisfies Partial<Koda.IPC.ServerIPC>
}
