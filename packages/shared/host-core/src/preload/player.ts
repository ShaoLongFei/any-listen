import type { PreloadRemoteChannels } from '.'

export const createExposePlayer = (client: AnyListen.IPC.ClientIPC) => {
  return {
    async playerAction(_event, action) {
      return client.playerAction(action)
    },
    async playListAction(_event, action) {
      return client.playListAction(action)
    },
    async playHistoryListAction(_event, action) {
      return client.playHistoryListAction(action)
    },
  } satisfies Partial<AnyListen.IPC.ClientIPCActions<unknown>>
}

export const createClientPlayer = (channels: PreloadRemoteChannels) => {
  const player = channels.queuePlayer ?? channels.remote
  return {
    async getPlayInfo() {
      return player.getPlayInfo()
    },
    async playerEvent(event) {
      return player.playerEvent(event)
    },
    async playListAction(action) {
      return player.playListAction(action)
    },
    async playHistoryListAction(action) {
      return player.playHistoryListAction(action)
    },
    async recordPlayStat(data) {
      return player.recordPlayStat(data)
    },
    async getMonthlyReport(month) {
      return player.getMonthlyReport(month)
    },
    async roamStart(req) {
      return player.roamStart(req)
    },
    async roamNextBatch(req) {
      return player.roamNextBatch(req)
    },
    async roamFeedback(req) {
      return player.roamFeedback(req)
    },
    async roamGetProfile() {
      return player.roamGetProfile()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
