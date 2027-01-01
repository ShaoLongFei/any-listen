import { isRoamOrigin, type QueueOrigin } from './store/queueOrigin'

export interface ListeningSessionSnapshot {
  readonly trackId: string
  readonly musicInfo: Koda.Music.MusicInfo | null
  readonly origin: QueueOrigin | null
  readonly accumulatedSec: number
  readonly durationSec: number
  readonly isRoam: boolean
  readonly statRecorded: boolean
  readonly feedbackReported: boolean
}

export interface ListeningStatEvent {
  readonly musicInfo: Koda.Music.MusicInfo
  readonly seconds: number
}

export interface ListeningFeedbackEvent {
  readonly musicInfo: Koda.Music.MusicInfo
  readonly event: Koda.IPCPlayer.RoamFeedbackType
  readonly listenedSeconds: number
  readonly durationSeconds: number
  readonly isRoam: boolean
  readonly roamSessionId?: string
}

export interface ListeningSessionTrackerCallbacks {
  readonly onRecordStat?: (event: ListeningStatEvent) => void
  readonly onRoamFeedback?: (event: ListeningFeedbackEvent) => void
}

const STAT_MIN_FLUSH_SECONDS = 10
const STAT_LIVE_THRESHOLD_SECONDS = 25
const MAX_CONTIGUOUS_DELTA_SECONDS = 3

/**
 * Unified single source of truth for per-track listening duration tracking.
 * Replaces duplicated `statTracker` (`preloadNextMusic.ts`) and `activeTrackTracker` (`roam/index.svelte.ts`).
 */
export class ListeningSessionTracker {
  private trackId = ''
  private musicInfo: Koda.Music.MusicInfo | null = null
  private origin: QueueOrigin | null = null
  private accumulatedSec = 0
  private durationSec = 0
  private lastTimeSec = 0
  private statRecorded = false
  private feedbackReported = false

  private readonly statListeners = new Set<(event: ListeningStatEvent) => void>()
  private readonly feedbackListeners = new Set<(event: ListeningFeedbackEvent) => void>()

  constructor(callbacks?: ListeningSessionTrackerCallbacks) {
    if (callbacks?.onRecordStat) this.statListeners.add(callbacks.onRecordStat)
    if (callbacks?.onRoamFeedback) this.feedbackListeners.add(callbacks.onRoamFeedback)
  }

  onRecordStat(listener: (event: ListeningStatEvent) => void): () => void {
    this.statListeners.add(listener)
    return () => {
      this.statListeners.delete(listener)
    }
  }

  onRoamFeedback(listener: (event: ListeningFeedbackEvent) => void): () => void {
    this.feedbackListeners.add(listener)
    return () => {
      this.feedbackListeners.delete(listener)
    }
  }

  getSnapshot(): ListeningSessionSnapshot {
    return {
      trackId: this.trackId,
      musicInfo: this.musicInfo,
      origin: this.origin,
      accumulatedSec: this.accumulatedSec,
      durationSec: this.durationSec,
      isRoam: isRoamOrigin(this.origin),
      statRecorded: this.statRecorded,
      feedbackReported: this.feedbackReported,
    }
  }

  markFeedbackReported(trackId?: string): void {
    if (trackId && this.trackId !== trackId) return
    this.feedbackReported = true
  }

  onTrackChanged(
    musicInfo: Koda.Music.MusicInfo | null,
    origin: QueueOrigin | null,
    currentTimeSec = 0,
    durationSec = 0
  ): void {
    // Flush previous track's pending stat and roam feedback before resetting for the new track.
    this.flushStat(STAT_MIN_FLUSH_SECONDS)
    this.flushFeedback()

    this.trackId = musicInfo?.id ?? ''
    this.musicInfo = musicInfo
    this.origin = origin
    this.accumulatedSec = 0
    this.durationSec = Math.max(0, durationSec)
    this.lastTimeSec = Math.max(0, currentTimeSec)
    this.statRecorded = false
    this.feedbackReported = false
  }

  onTimeUpdate(params: {
    readonly trackId: string | null
    readonly musicInfo: Koda.Music.MusicInfo | null
    readonly origin: QueueOrigin | null
    readonly playing: boolean
    readonly currentTimeSec: number
    readonly durationSec: number
  }): void {
    if (!params.playing || !params.trackId) return

    if (this.trackId !== params.trackId) {
      this.trackId = params.trackId
      this.musicInfo = params.musicInfo
      this.origin = params.origin
      this.accumulatedSec = 0
      this.durationSec = Math.max(0, params.durationSec)
      this.lastTimeSec = Math.max(0, params.currentTimeSec)
      this.statRecorded = false
      this.feedbackReported = false
      return
    }

    if (params.durationSec > 0) {
      this.durationSec = params.durationSec
    }

    const delta = params.currentTimeSec - this.lastTimeSec
    if (delta > 0 && delta < MAX_CONTIGUOUS_DELTA_SECONDS) {
      this.accumulatedSec += delta
    }
    this.lastTimeSec = params.currentTimeSec

    if (!this.statRecorded && this.accumulatedSec >= STAT_LIVE_THRESHOLD_SECONDS) {
      this.flushStat(STAT_LIVE_THRESHOLD_SECONDS)
    }
  }

  onTrackEnded(): void {
    this.flushStat(STAT_MIN_FLUSH_SECONDS)
    this.flushFeedback('complete')
  }

  onPlayError(): void {
    if (isRoamOrigin(this.origin)) {
      this.flushFeedback('play_error')
    }
  }

  flushStat(minSeconds = STAT_MIN_FLUSH_SECONDS): boolean {
    if (this.statRecorded || !this.musicInfo || this.accumulatedSec < minSeconds) {
      return false
    }
    this.statRecorded = true
    const payload: ListeningStatEvent = {
      musicInfo: this.musicInfo,
      seconds: Math.round(this.accumulatedSec),
    }
    for (const listener of this.statListeners) {
      listener(payload)
    }
    return true
  }

  flushFeedback(forcedEvent?: Koda.IPCPlayer.RoamFeedbackType): boolean {
    if (this.feedbackReported || !this.musicInfo) return false

    const isRoam = isRoamOrigin(this.origin)
    let event: Koda.IPCPlayer.RoamFeedbackType | null = forcedEvent ?? null
    if (!event) {
      const ratio = this.durationSec > 0 ? this.accumulatedSec / this.durationSec : 0
      if (ratio >= 0.8 || (this.durationSec === 0 && this.accumulatedSec >= 90)) {
        event = 'complete'
      } else if (isRoam && this.accumulatedSec >= 1.5 && this.accumulatedSec < 15 && ratio < 0.25) {
        event = 'skip_early'
      } else if (isRoam && this.accumulatedSec >= 15) {
        event = 'skip_mid'
      }
    }
    if (!event) return false

    this.feedbackReported = true
    const roamSessionId = this.origin && isRoamOrigin(this.origin) && this.origin.sessionId ? this.origin.sessionId : undefined
    const payload: ListeningFeedbackEvent = {
      musicInfo: this.musicInfo,
      event,
      listenedSeconds: Math.round(this.accumulatedSec),
      durationSeconds: Math.round(this.durationSec),
      isRoam,
      ...(roamSessionId ? { roamSessionId } : {}),
    }
    for (const listener of this.feedbackListeners) {
      listener(payload)
    }
    return true
  }

  reset(): void {
    this.trackId = ''
    this.musicInfo = null
    this.origin = null
    this.accumulatedSec = 0
    this.durationSec = 0
    this.lastTimeSec = 0
    this.statRecorded = false
    this.feedbackReported = false
  }
}

export const listeningSessionTracker = new ListeningSessionTracker()
