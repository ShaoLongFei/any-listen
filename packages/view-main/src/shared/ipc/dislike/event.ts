import SingleEvent from '@koda/web/SimpleSingleEvent'

export const dislikeActionEvent = new SingleEvent<[action: Koda.IPCDislikeList.ActionList]>()
