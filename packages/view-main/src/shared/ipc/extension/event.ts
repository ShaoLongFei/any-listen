import SingleEvent from '@koda/web/SimpleSingleEvent'

export const extensionEvent = new SingleEvent<[action: Koda.IPCExtension.EventExtension]>()
