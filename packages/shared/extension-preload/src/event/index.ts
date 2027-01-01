import SingleEvent from './SimpleSingleEvent'

export const localeEvent: SingleEvent<[AnyListen_API.Locale]> = new SingleEvent<[AnyListen_API.Locale]>()
export const configurationEvent = new SingleEvent<[keys: string[], configuration: Record<string, unknown>]>()
export const musicListActionEvent = new SingleEvent<[Koda.IPCList.ActionList]>()
export const playerEvent = new SingleEvent<[Koda.IPCPlayer.PlayerEvent]>()
export const playListActionEvent = new SingleEvent<[Koda.IPCPlayer.PlayListAction]>()
export const playHistoryListActionEvent = new SingleEvent<[Koda.IPCPlayer.PlayHistoryListAction]>()
