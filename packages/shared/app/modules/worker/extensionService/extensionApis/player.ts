import { cloneData } from '@koda/common/utils'

import { extensionState } from '../state'
export const createPlayer = (extension: Koda.Extension.Extension) => {
  const player = {
    async getPlayInfo() {
      const data = await extensionState.remoteFuncs.getPlayInfo()
      return cloneData(data)
    },
    async playListAction(action: Koda.IPCPlayer.PlayListAction) {
      await extensionState.remoteFuncs.playListAction(cloneData(action))
    },
    async playHistoryListAction(action: Koda.IPCPlayer.PlayHistoryListAction) {
      await extensionState.remoteFuncs.playHistoryListAction(cloneData(action))
    },
    async playerAction(action: Koda.IPCPlayer.ActionPlayer) {
      await extensionState.remoteFuncs.playerAction(cloneData(action))
    },
  } as const
  if (extension.grant.includes('player')) return player
  return {} as unknown as typeof player
}
