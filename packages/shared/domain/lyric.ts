import type { TrackLyricsContent } from './track'

export interface LyricTrackSummary {
  readonly id: string | null
  readonly name: string
  readonly singer: string
  readonly albumName: string
  readonly durationMs: number | null
  readonly coverUrl: string | null
}

export type LyricPlaybackStatus =
  | 'playing'
  | 'paused'
  | 'stopped'
  | 'loading'
  | 'buffering'
  | 'ended'
  | 'error'

export interface LyricWindowSnapshot {
  readonly rev: number
  readonly trackSummary: LyricTrackSummary | null
  readonly lyric: TrackLyricsContent | null
  readonly playbackStatus: LyricPlaybackStatus
  readonly anchorTimeMs: number
  readonly updatedAtMs: number
  readonly playbackRate: number
  readonly offsetMs: number
}
