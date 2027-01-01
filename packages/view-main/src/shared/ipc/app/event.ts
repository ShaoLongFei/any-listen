import SingleEvent from '@koda/web/SimpleSingleEvent'

export const settingChangedEvent = new SingleEvent<
  [keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>]
>()

export const deeplinkEvent = new SingleEvent<[deeplink: string]>()

export const winShowEvent = new SingleEvent<[show: boolean]>()

export const closeMessageBoxEvent = new SingleEvent<[key: string]>()

export const appLogEvent = new SingleEvent<[type: Koda.LogType, log: string]>()

export const cacheUpdatedEvent = new SingleEvent<[kind: Koda.IPCCommon.CacheUpdateKind]>()

export const audioResolveStageEvent = new SingleEvent<
  [traceId: string, stage: Koda.IPCMusic.AudioResolveStage]
>()
