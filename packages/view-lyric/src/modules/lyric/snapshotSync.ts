export interface SnapshotSyncDiff {
  readonly accepted: true
  readonly snapshot: Koda.DesktopLyric.LyricWindowSnapshot
  readonly interpolatedTimeMs: number
  readonly trackChanged: boolean
  readonly lyricChanged: boolean
  readonly statusChanged: boolean
  readonly rateChanged: boolean
  readonly offsetChanged: boolean
}

export interface SnapshotSyncRejected {
  readonly accepted: false
  readonly reason: 'invalid_rev' | 'stale_rev'
  readonly lastRev: number
}

export type SnapshotSyncResult = SnapshotSyncDiff | SnapshotSyncRejected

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

const buildLyricSignature = (lyric: Koda.DesktopLyric.LyricSnapshotContent | null): string => {
  if (!lyric) return ''
  return `${lyric.lyric.length}:${lyric.lyric.slice(0, 64)}|${lyric.tlyric?.length ?? 0}|${lyric.rlyric?.length ?? 0}|${lyric.awlyric?.length ?? 0}`
}

/**
 * Pure monotonic `LyricWindowSnapshot` consumer for `view-lyric`.
 * - Drops any packet with `!Number.isInteger(rev) || rev <= lastRev`.
 * - Tracks semantic diffs (`trackChanged`, `lyricChanged`, `statusChanged`, `rateChanged`, `offsetChanged`).
 * - Provides continuous time interpolation from the last accepted snapshot.
 */
export class LyricSnapshotConsumer {
  private lastRev = 0
  private lastTrackId: string | null = null
  private lastLyricSig = ''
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

    const nextTrackId = snapshot.trackSummary?.id ?? null
    const nextLyricSig = buildLyricSignature(snapshot.lyric)

    const trackChanged = this.lastSnapshot === null || nextTrackId !== this.lastTrackId
    const lyricChanged = this.lastSnapshot === null || trackChanged || nextLyricSig !== this.lastLyricSig
    const statusChanged = this.lastSnapshot === null || snapshot.playbackStatus !== this.lastStatus
    const rateChanged = this.lastSnapshot === null || snapshot.playbackRate !== this.lastRate
    const offsetChanged = this.lastSnapshot === null || snapshot.offsetMs !== this.lastOffset

    this.lastRev = snapshot.rev
    this.lastTrackId = nextTrackId
    this.lastLyricSig = nextLyricSig
    this.lastStatus = snapshot.playbackStatus
    this.lastRate = snapshot.playbackRate
    this.lastOffset = snapshot.offsetMs
    this.lastSnapshot = snapshot

    return {
      accepted: true,
      snapshot,
      interpolatedTimeMs: interpolateSnapshotTimeMs(snapshot, nowMs),
      trackChanged,
      lyricChanged,
      statusChanged,
      rateChanged,
      offsetChanged,
    }
  }

  getInterpolatedTimeMs(nowMs: number = Date.now()): number {
    if (!this.lastSnapshot) return 0
    return interpolateSnapshotTimeMs(this.lastSnapshot, nowMs)
  }

  reset(): void {
    this.lastRev = 0
    this.lastTrackId = null
    this.lastLyricSig = ''
    this.lastStatus = null
    this.lastRate = null
    this.lastOffset = null
    this.lastSnapshot = null
  }
}

export const lyricSnapshotConsumer = new LyricSnapshotConsumer()
