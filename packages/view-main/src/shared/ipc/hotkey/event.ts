import SingleEvent from '@koda/web/SimpleSingleEvent'

export const hotKeyEnabledEvent = new SingleEvent<[info: Koda.HotKey.Enable]>()

export const hotKeyConfigUpdatedEvent = new SingleEvent<[config: Koda.HotKey.Config]>()
