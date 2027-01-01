import { lyricWindowSnapshotEvent } from '@/shared/ipc/app/event'

import { lyricWindowSnapshotDirectEvent, playerEvent, settingChangedEvent, themeChangedEvent } from './event'

export const exposeObj: Koda.IPCWinLyricActions.IPCWinLyricActions = {
  async ping() {},
  async settingChanged(keys, setting) {
    settingChangedEvent.emit(keys, setting)
  },
  async themeChanged(theme) {
    themeChangedEvent.emit(theme)
  },
  async playerEvent(event) {
    playerEvent.emit(event)
  },
  async onLyricWindowSnapshot(snapshot) {
    lyricWindowSnapshotDirectEvent.emit(snapshot)
    lyricWindowSnapshotEvent.emit(snapshot)
  },
}
