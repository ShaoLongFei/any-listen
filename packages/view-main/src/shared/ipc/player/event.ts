import SingleEvent from '@koda/web/SimpleSingleEvent'

export const playerActionEvent = new SingleEvent<[action: Koda.IPCPlayer.ActionPlayer]>()

export const playListActionEvent = new SingleEvent<[action: Koda.IPCPlayer.PlayListAction]>()

export const playHistoryListActionEvent = new SingleEvent<[action: Koda.IPCPlayer.PlayHistoryListAction]>()
