/**
 * Predictive next-track prefetch, standby deck staleness guard, and gapless/crossfade
 * trigger predicates shared by the Desktop/Web player pipeline.
 */

export const PREDICTIVE_PREFETCH_REMAINING_SEC = 25
export const SHORT_TRACK_IMMEDIATE_PREFETCH_DURATION_SEC = 35
export const MIN_CROSSFADE_HEADROOM_SEC = 4

export interface PredictivePrefetchInput {
  currentTime: number
  duration: number
  isPlaying: boolean
}

/**
 * Returns true when the player should proactively resolve + warm the next track's
 * audio head/tail-moov and pre-load the standby `<audio>` deck:
 * - Immediately for short tracks (`duration < 35s`)
 * - Whenever remaining time `<= 25s`
 */
export function shouldTriggerPredictivePrefetch(input: PredictivePrefetchInput): boolean {
  const { currentTime, duration, isPlaying } = input
  if (!isPlaying) return false
  if (!Number.isFinite(duration) || duration <= 0) return false
  if (duration < SHORT_TRACK_IMMEDIATE_PREFETCH_DURATION_SEC) return true
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0
  return duration - safeTime <= PREDICTIVE_PREFETCH_REMAINING_SEC
}

export interface CrossfadeTriggerInput {
  currentTime: number
  duration: number
  crossfadeSec: number
  isSingleLoop: boolean
  isCrossfading: boolean
  alreadyTriggered: boolean
  hasPrewarmedReady: boolean
  playbackRate?: number
}

/**
 * Returns true when an equal-power crossfade should start into the prewarmed standby deck.
 */
export function shouldTriggerCrossfade(input: CrossfadeTriggerInput): boolean {
  const {
    currentTime,
    duration,
    crossfadeSec,
    isSingleLoop,
    isCrossfading,
    alreadyTriggered,
    hasPrewarmedReady,
    playbackRate = 1,
  } = input
  if (isSingleLoop || isCrossfading || alreadyTriggered || !hasPrewarmedReady) return false
  if (!Number.isFinite(crossfadeSec) || crossfadeSec <= 0) return false
  const effectiveWindowSec = crossfadeSec * Math.max(0.5, Number.isFinite(playbackRate) ? playbackRate : 1)
  if (!Number.isFinite(duration) || duration <= effectiveWindowSec + MIN_CROSSFADE_HEADROOM_SEC) return false
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0
  return duration - safeTime <= effectiveWindowSec
}

export interface PrewarmGuardState {
  generation: number
  inFlightTrackId: string | null
  prewarmedTrackId: string | null
  prewarmedUrl: string | null
}

export interface PrewarmGuardOptions {
  failCooldownMs?: number
  maxFailAttempts?: number
  now?: () => number
}

const DEFAULT_PREWARM_FAIL_COOLDOWN_MS = 15_000
const DEFAULT_PREWARM_MAX_FAIL_ATTEMPTS = 2

/**
 * Generation-fenced guard that prevents stale async next-track preloads from
 * polluting the standby `<audio>` deck after queue/track/mode changes, and
 * suppresses tight retry storms when a candidate next track fails to resolve.
 */
export function createPrewarmGuard(options: PrewarmGuardOptions = {}) {
  const failCooldownMs = options.failCooldownMs ?? DEFAULT_PREWARM_FAIL_COOLDOWN_MS
  const maxFailAttempts = options.maxFailAttempts ?? DEFAULT_PREWARM_MAX_FAIL_ATTEMPTS
  const now = options.now ?? (() => Date.now())
  const failures = new Map<string, { count: number; nextRetryAt: number }>()

  const state: PrewarmGuardState = {
    generation: 0,
    inFlightTrackId: null,
    prewarmedTrackId: null,
    prewarmedUrl: null,
  }

  return {
    getState(): Readonly<PrewarmGuardState> {
      return { ...state }
    },

    /**
     * Invalidate in-flight and optionally already-prewarmed standby state.
     * If `keepTrackId` matches the already-prewarmed track, preserves it to avoid redundant reloads.
     * Returns `true` if the standby deck should be cleared.
     */
    invalidate(keepTrackId?: string | null): boolean {
      state.generation++
      state.inFlightTrackId = null
      if (!keepTrackId) {
        failures.clear()
      } else {
        for (const id of failures.keys()) {
          if (id !== keepTrackId) failures.delete(id)
        }
      }
      if (keepTrackId && state.prewarmedTrackId === keepTrackId && state.prewarmedUrl) {
        return false
      }
      const hadPrewarm = state.prewarmedTrackId !== null || state.prewarmedUrl !== null
      state.prewarmedTrackId = null
      state.prewarmedUrl = null
      return hadPrewarm
    },

    /**
     * Begin an async prewarm attempt for `trackId`.
     * Returns `null` if this track is already in-flight, already prewarmed,
     * or currently suppressed by failure backoff/cap.
     */
    begin(trackId: string): number | null {
      if (!trackId) return null
      if (state.inFlightTrackId === trackId) return null
      if (state.prewarmedTrackId === trackId && state.prewarmedUrl) return null
      const failed = failures.get(trackId)
      if (failed && (failed.count >= maxFailAttempts || now() < failed.nextRetryAt)) {
        return null
      }
      state.generation++
      state.inFlightTrackId = trackId
      return state.generation
    },

    isCurrent(token: number, trackId: string): boolean {
      return token === state.generation && state.inFlightTrackId === trackId
    },

    /**
     * Commit a resolved URL for `trackId` only if `token` is still the active generation.
     */
    commit(token: number, trackId: string, url: string): boolean {
      if (!this.isCurrent(token, trackId) || !url) return false
      failures.delete(trackId)
      state.inFlightTrackId = null
      state.prewarmedTrackId = trackId
      state.prewarmedUrl = url
      return true
    },

    fail(token: number, trackId: string): void {
      if (this.isCurrent(token, trackId)) {
        state.inFlightTrackId = null
        const prev = failures.get(trackId)
        const count = (prev?.count ?? 0) + 1
        failures.set(trackId, { count, nextRetryAt: now() + failCooldownMs })
      }
    },

    /** Look up the committed prewarmed URL only if it matches `trackId`. */
    peek(trackId: string): string | null {
      if (!trackId || state.prewarmedTrackId !== trackId) return null
      return state.prewarmedUrl
    },
  }
}
