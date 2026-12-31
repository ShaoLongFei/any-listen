import SingleEvent from '@koda/web/SimpleSingleEvent'

export const listActionEvent = new SingleEvent<[action: Koda.IPCList.ActionList]>()
