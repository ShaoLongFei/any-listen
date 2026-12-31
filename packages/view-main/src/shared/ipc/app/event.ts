import SingleEvent from '@koda/web/SimpleSingleEvent'

export const settingChangedEvent = new SingleEvent<
  [keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>]
>()

export const deeplinkEvent = new SingleEvent<[deeplink: string]>()

export const winShowEvent = new SingleEvent<[show: boolean]>()

export const closeMessageBoxEvent = new SingleEvent<[key: string]>()

export const createDesktopLyricProcessEvent = new SingleEvent<[posts: MessagePort[]]>()

export const appLogEvent = new SingleEvent<[type: Koda.LogType, log: string]>()
