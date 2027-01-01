import SingleEvent from '@koda/web/SimpleSingleEvent'

export const settingChangedEvent = new SingleEvent<
  [keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>]
>()

export const themeChangedEvent = new SingleEvent<[action: Koda.ThemeSetting]>()

export const playerEvent = new SingleEvent<[action: Koda.IPCPlayer.PlayerEvent]>()

export const lyricWindowSnapshotDirectEvent = new SingleEvent<[snapshot: Koda.DesktopLyric.LyricWindowSnapshot]>()
