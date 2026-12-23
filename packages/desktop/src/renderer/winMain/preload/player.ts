import type { ClientCall, ExposeFunctions, MainCall } from '.'

// 暴露给后端的方法
export const createExposePlayer = (client: ClientCall) => {
  return {
    async playerAction(event, action) {
      return client.playerAction(action)
    },
    async playListAction(event, action) {
      return client.playListAction(action)
    },
    async playHistoryListAction(event, action) {
      return client.playHistoryListAction(action)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientPlayer = (main: MainCall) => {
  return {
    async getPlayInfo() {
      return main.getPlayInfo()
    },
    async playerEvent(event) {
      return main.playerEvent(event)
    },
    async playListAction(action) {
      return main.playListAction(action)
    },
    async playHistoryListAction(action) {
      return main.playHistoryListAction(action)
    },
    async recordPlayStat(data) {
      return main.recordPlayStat(data)
    },
    async getMonthlyReport(month) {
      return main.getMonthlyReport(month)
    },
    async roamStart(req) {
      return main.roamStart(req)
    },
    async roamNextBatch(req) {
      return main.roamNextBatch(req)
    },
    async roamFeedback(req) {
      return main.roamFeedback(req)
    },
    async roamGetProfile() {
      return main.roamGetProfile()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
