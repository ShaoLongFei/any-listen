import { lyricState } from '@/modules/lyric/store/state'
import { playerState } from '@/modules/player/store/state'
import { getCurrentTime } from '@/plugins/player'
import { sendLyricWindowSnapshot } from '@/shared/ipc/app'
import { sendLyricWindowSnapshotDirect } from '@/shared/ipcLyric'

import { LyricWindowSnapshotEmitter, type LyricSnapshotBuilderDeps } from './windowSnapshotCore'

export { LyricWindowSnapshotEmitter, type LyricSnapshotBuilderDeps }

export const lyricWindowSnapshotEmitter = new LyricWindowSnapshotEmitter({
  getPlayerState: () => playerState,
  getLyricOffsetMs: () => lyricState.offset,
  getCurrentTimeSec: () => {
    try {
      const live = getCurrentTime()
      if (Number.isFinite(live) && live >= 0) return live
    } catch {
      // Audio element not yet initialized; fall back to store progress.
    }
    return playerState.progress.nowPlayTime
  },
  dispatch: (snapshot) => {
    void Promise.resolve(sendLyricWindowSnapshot(snapshot)).catch(() => {})
    void Promise.resolve(sendLyricWindowSnapshotDirect(snapshot)).catch(() => {})
  },
})

export const emitLyricWindowSnapshot = (
  status?: Koda.DesktopLyric.LyricPlaybackStatus,
  anchorTimeSecOverride?: number
): Koda.DesktopLyric.LyricWindowSnapshot => {
  if (status) {
    lyricWindowSnapshotEmitter.setPlaybackStatus(status)
  }
  return lyricWindowSnapshotEmitter.emit(anchorTimeSecOverride)
}
