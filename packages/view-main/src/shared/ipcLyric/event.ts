import SingleEvent from '@koda/web/SimpleSingleEvent'

export const desktopLyricInitedEvent = new SingleEvent<[ipc: Koda.IPCWinLyricActions.IPCWinLyricActions]>()
export const desktopLyricDestroyedEvent = new SingleEvent()
