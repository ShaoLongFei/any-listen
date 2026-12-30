import { getDislikeListInfo, sendDislikeAction } from '@any-listen/app/modules/dislikeList'

export function createExposeDislike<TSession>() {
  return {
    async getDislikeInfo(_session: TSession) {
      return getDislikeListInfo()
    },
    async dislikeAction(_session: TSession, action: AnyListen.IPCDislikeList.ActionList) {
      return sendDislikeAction(action)
    },
  }
}
