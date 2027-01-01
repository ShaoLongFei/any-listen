import { lyricWindowSnapshotEvent, mouseLeaveEvent } from './event'

export default {
  async mouseLeave() {
    mouseLeaveEvent.emit()
  },
  async onLyricWindowSnapshot(snapshot: Koda.DesktopLyric.LyricWindowSnapshot) {
    lyricWindowSnapshotEvent.emit(snapshot)
  },
} satisfies Partial<Koda.IPC_Lyric.ClientIPC>
