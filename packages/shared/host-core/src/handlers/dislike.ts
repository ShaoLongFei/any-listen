import { getDislikeListInfo, sendDislikeAction } from '@koda/app/modules/dislikeList'

export function createExposeDislike<TSession>() {
  return {
    async getDislikeInfo(_session: TSession) {
      return getDislikeListInfo()
    },
    async dislikeAction(_session: TSession, action: Koda.IPCDislikeList.ActionList) {
      return sendDislikeAction(action)
    },
  }
}
