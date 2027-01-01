import SingleEvent from '@koda/web/SimpleSingleEvent'

export const mouseLeaveEvent = new SingleEvent()
export const lyricWindowSnapshotEvent = new SingleEvent<[snapshot: Koda.DesktopLyric.LyricWindowSnapshot]>()
