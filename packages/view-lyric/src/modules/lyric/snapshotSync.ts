export interface SnapshotSyncDiff {
  readonly accepted: true
  readonly snapshot: Koda.DesktopLyric.LyricWindowSnapshot
  readonly interpolatedTimeMs: number
  readonly trackChanged: boolean
  readonly lyricChanged: boolean
  readonly statusChanged: boolean
  readonly rateChanged: boolean
  readonly offsetChanged: boolean
  readonly timeJumped: boolean
}

export interface SnapshotSyncRejected {
  readonly accepted: false
  readonly reason: 'invalid_rev' | 'stale_rev'
  readonly lastRev: number
}

export type SnapshotSyncResult = SnapshotSyncDiff | SnapshotSyncRejected

const PLAYING_TIME_JUMP_THRESHOLD_MS = 150
const PAUSED_TIME_JUMP_THRESHOLD_MS = 50

/**
 * Computes smoothly interpolated playback time in milliseconds from a `LyricWindowSnapshot`.
 * Eliminates fragmented IPC polling and `>1.5s` jump-guessing heuristics.
 */
export const interpolateSnapshotTimeMs = (
  snapshot: Pick<
    Koda.DesktopLyric.LyricWindowSnapshot,
    'anchorTimeMs' | 'updatedAtMs' | 'playbackRate' | 'playbackStatus' | 'trackSummary'
  >,
  nowMs: number = Date.now()
): number => {
  const baseMs = Number.isFinite(snapshot.anchorTimeMs) ? Math.max(0, snapshot.anchorTimeMs) : 0
  if (snapshot.playbackStatus !== 'playing') {
    return baseMs
  }
  const rate = Number.isFinite(snapshot.playbackRate) && snapshot.playbackRate > 0 ? snapshot.playbackRate : 1
  const elapsedMs = Math.max(0, nowMs - snapshot.updatedAtMs) * rate
  const interpolated = baseMs + elapsedMs
  const durationMs = snapshot.trackSummary?.durationMs
  if (durationMs != null && Number.isFinite(durationMs) && durationMs > 0) {
    return Math.min(interpolated, durationMs)
  }
  return interpolated
}

const isSameLyricContent = (
  a: Koda.DesktopLyric.LyricSnapshotContent | null,
  b: Koda.DesktopLyric.LyricSnapshotContent | null
): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.lyric === b.lyric &&
    (a.tlyric ?? null) === (b.tlyric ?? null) &&
    (a.rlyric ?? null) === (b.rlyric ?? null) &&
    (a.awlyric ?? null) === (b.awlyric ?? null)
  )
}

/**
 * Pure monotonic `LyricWindowSnapshot` consumer for `view-lyric`.
 * - Drops any packet with `!Number.isInteger(rev) || rev <= lastRev`.
 * - Tracks semantic diffs (`trackChanged`, `lyricChanged`, `statusChanged`, `rateChanged`, `offsetChanged`, `timeJumped`).
 * - Provides continuous time interpolation from the last accepted snapshot.
 */
export class LyricSnapshotConsumer {
  private lastRev = 0
  private lastTrackId: string | null = null
  private lastLyric: Koda.DesktopLyric.LyricSnapshotContent | null = null
  private lastStatus: Koda.DesktopLyric.LyricPlaybackStatus | null = null
  private lastRate: number | null = null
  private lastOffset: number | null = null
  private lastSnapshot: Koda.DesktopLyric.LyricWindowSnapshot | null = null

  get rev(): number {
    return this.lastRev
  }

  get currentSnapshot(): Koda.DesktopLyric.LyricWindowSnapshot | null {
    return this.lastSnapshot
  }

  apply(snapshot: Koda.DesktopLyric.LyricWindowSnapshot, nowMs: number = Date.now()): SnapshotSyncResult {
    if (!Number.isInteger(snapshot.rev) || snapshot.rev <= 0) {
      return { accepted: false, reason: 'invalid_rev', lastRev: this.lastRev }
    }
    if (snapshot.rev <= this.lastRev) {
      return { accepted: false, reason: 'stale_rev', lastRev: this.lastRev }
    }

    const prevSnapshot = this.lastSnapshot
    const interpolatedTimeMs = interpolateSnapshotTimeMs(snapshot, nowMs)
    const nextTrackId = snapshot.trackSummary?.id ?? null

    const trackChanged = prevSnapshot === null || nextTrackId !== this.lastTrackId
    const lyricChanged = prevSnapshot === null || trackChanged || !isSameLyricContent(this.lastLyric, snapshot.lyric)
    const statusChanged = prevSnapshot === null || snapshot.playbackStatus !== this.lastStatus
    const rateChanged = prevSnapshot === null || snapshot.playbackRate !== this.lastRate
    const offsetChanged = prevSnapshot === null || snapshot.offsetMs !== this.lastOffset
    const timeJumped =
      prevSnapshot === null ||
      Math.abs(interpolatedTimeMs - interpolateSnapshotTimeMs(prevSnapshot, nowMs)) >=
        (snapshot.playbackStatus === 'playing' ? PLAYING_TIME_JUMP_THRESHOLD_MS : PAUSED_TIME_JUMP_THRESHOLD_MS)

    this.lastRev = snapshot.rev
    this.lastTrackId = nextTrackId
    this.lastLyric = snapshot.lyric
    this.lastStatus = snapshot.playbackStatus
    this.lastRate = snapshot.playbackRate
    this.lastOffset = snapshot.offsetMs
    this.lastSnapshot = snapshot

    return {
      accepted: true,
      snapshot,
      interpolatedTimeMs,
      trackChanged,
      lyricChanged,
      statusChanged,
      rateChanged,
      offsetChanged,
      timeJumped,
    }
  }

  getInterpolatedTimeMs(nowMs: number = Date.now()): number {
    if (!this.lastSnapshot) return 0
    return interpolateSnapshotTimeMs(this.lastSnapshot, nowMs)
  }

  reset(): void {
    this.lastRev = 0
    this.lastTrackId = null
    this.lastLyric = null
    this.lastStatus = null
    this.lastRate = null
    this.lastOffset = null
    this.lastSnapshot = null
  }
}

export const lyricSnapshotConsumer = new LyricSnapshotConsumer()
