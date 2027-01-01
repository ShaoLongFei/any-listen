export interface LyricSnapshotBuilderDeps {
  readonly getPlayerState: () => {
    readonly musicInfo: Koda.Player.MusicInfo
    readonly progress: { readonly nowPlayTime: number; readonly maxPlayTime: number }
    readonly playbackRate: number
  }
  readonly getLyricOffsetMs: () => number
  readonly getCurrentTimeSec: () => number
  readonly now?: () => number
  readonly dispatch: (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => void
}

export class LyricWindowSnapshotEmitter {
  private rev = 0
  private playbackStatus: Koda.DesktopLyric.LyricPlaybackStatus = 'stopped'
  private readonly now: () => number

  constructor(private readonly deps: LyricSnapshotBuilderDeps) {
    this.now = deps.now ?? Date.now
  }

  get currentRev(): number {
    return this.rev
  }

  get currentStatus(): Koda.DesktopLyric.LyricPlaybackStatus {
    return this.playbackStatus
  }

  setPlaybackStatus(status: Koda.DesktopLyric.LyricPlaybackStatus): void {
    this.playbackStatus = status
  }

  buildSnapshot(anchorTimeSecOverride?: number): Koda.DesktopLyric.LyricWindowSnapshot {
    const pState = this.deps.getPlayerState()
    const mInfo = pState.musicInfo
    const rawTimeSec =
      anchorTimeSecOverride !== undefined && Number.isFinite(anchorTimeSecOverride)
        ? anchorTimeSecOverride
        : this.deps.getCurrentTimeSec()
    const anchorTimeMs = Math.max(
      0,
      Math.round((Number.isFinite(rawTimeSec) ? rawTimeSec : pState.progress.nowPlayTime) * 1000)
    )
    const durationMs =
      Number.isFinite(pState.progress.maxPlayTime) && pState.progress.maxPlayTime > 0
        ? Math.round(pState.progress.maxPlayTime * 1000)
        : null

    const trackSummary: Koda.DesktopLyric.LyricTrackSummary | null = mInfo.id
      ? {
          id: mInfo.id,
          name: mInfo.name,
          singer: mInfo.singer,
          albumName: mInfo.album,
          durationMs,
          coverUrl: mInfo.pic ?? null,
        }
      : null

    const lyric: Koda.DesktopLyric.LyricSnapshotContent | null =
      mInfo.id && mInfo.lrc
        ? {
            lyric: mInfo.lrc,
            tlyric: mInfo.tlrc ?? null,
            rlyric: mInfo.rlrc ?? null,
            awlyric: mInfo.awlrc ?? null,
          }
        : null

    const updatedAtMs = this.now()
    const wallFloor = Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? Math.floor(updatedAtMs) * 1000 : 0
    this.rev = Math.max(this.rev + 1, wallFloor)
    return {
      rev: this.rev,
      trackSummary,
      lyric,
      playbackStatus: this.playbackStatus,
      anchorTimeMs,
      updatedAtMs,
      playbackRate: pState.playbackRate > 0 ? pState.playbackRate : 1,
      offsetMs: this.deps.getLyricOffsetMs(),
    }
  }

  emit(anchorTimeSecOverride?: number): Koda.DesktopLyric.LyricWindowSnapshot {
    const snapshot = this.buildSnapshot(anchorTimeSecOverride)
    this.deps.dispatch(snapshot)
    return snapshot
  }
}
