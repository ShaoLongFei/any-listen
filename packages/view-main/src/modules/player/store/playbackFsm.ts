export type PlaybackPhase =
  | 'idle'
  | 'resolving'
  | 'loading'
  | 'playing'
  | 'buffering'
  | 'paused'
  | 'error_cooldown'
  | 'stopped'

export type PlaybackTimerKey =
  | 'resolveLoad'
  | 'resolveTimeoutSkip'
  | 'resolveErrorSkip'
  | 'mediaLoad'
  | 'mediaErrorSkip'

export const PLAYBACK_TIMER_MS: Record<PlaybackTimerKey, number> = {
  resolveLoad: 12000,
  resolveTimeoutSkip: 1000,
  resolveErrorSkip: 5000,
  mediaLoad: 25000,
  mediaErrorSkip: 1000,
}

export type ResolveStage = 'primary' | 'alternatives'

export interface PlaybackFsmState {
  phase: PlaybackPhase
  trackId: string | null
  traceId: string | null
  resolveStage: ResolveStage
  fromCache: boolean
  isRefresh: boolean
  intentPlaying: boolean
  enginePlaying: boolean
  mediaLoadTimedOutTrackId: string | null
  errorRefreshCount: number
  consecutiveErrorCount: number
  errorVisitedTrackIds: readonly string[]
}

export type PlaybackFsmEvent =
  | {
      type: 'PLAY_TRACK'
      trackId: string
      traceId: string
      prewarmedUrl?: string | null
      autoSkipOnError?: boolean
      isRefresh?: boolean
      fromErrorSkip?: boolean
    }
  | {
      type: 'RESOLVE_REQUEST'
      trackId: string
      traceId: string
      prewarmedUrl?: string | null
      autoSkipOnError?: boolean
      isRefresh?: boolean
    }
  | { type: 'RESOLVE_STAGE'; traceId: string; stage: ResolveStage }
  | { type: 'RESOLVE_SUCCEEDED'; traceId: string; url: string; fromCache?: boolean }
  | { type: 'RESOLVE_FAILED'; traceId: string; message: string; isTimeout?: boolean; autoSkipOnError?: boolean }
  | { type: 'AUDIO_LOADSTART'; autoSkipOnError?: boolean }
  | { type: 'AUDIO_LOADEDDATA' }
  | { type: 'AUDIO_PLAYING' }
  | { type: 'AUDIO_WAITING' }
  | { type: 'AUDIO_PAUSED' }
  | { type: 'AUDIO_EMPTIED' }
  | { type: 'AUDIO_ENDED' }
  | { type: 'AUDIO_ERROR'; code?: number; autoSkipOnError?: boolean; documentHidden?: boolean; traceId?: string }
  | { type: 'TRACK_CHANGED'; trackId: string | null }
  | {
      type: 'USER_PLAY'
      isEngineEmpty?: boolean
      traceId?: string
      prewarmedUrl?: string | null
      autoSkipOnError?: boolean
    }
  | { type: 'USER_PAUSE' }
  | { type: 'USER_STOP' }
  | { type: 'QUEUE_ENDED' }
  | { type: 'TIMER_FIRED'; key: PlaybackTimerKey; trackId?: string | null }

export type PlaybackFsmEffect =
  | { type: 'SET_INTENT_PLAYING'; value: boolean }
  | { type: 'SET_ENGINE_PLAYING'; value: boolean }
  | { type: 'SET_STATUS_KEY'; key: string }
  | { type: 'SET_STATUS_RAW'; text: string }
  | { type: 'START_RESOLVE'; trackId: string; traceId: string; isRefresh: boolean }
  | { type: 'REQUEST_RESOLVE'; trackId: string; isRefresh: boolean }
  | { type: 'REFRESH_PREWARM_URL'; trackId: string; traceId: string }
  | { type: 'ATTACH_RESOURCE'; url: string }
  | { type: 'ENGINE_PLAY' }
  | { type: 'ENGINE_PAUSE' }
  | { type: 'ENGINE_STOP' }
  | { type: 'CLEAR_PREWARM' }
  | { type: 'RESET_TRACE' }
  | { type: 'MARK_TRACE'; name: 'url' | 'resolve-error'; traceId: string }
  | { type: 'EMIT_PLAYER_ERROR' }
  | { type: 'EMIT_PLAYER_STOP' }
  | { type: 'SKIP_NEXT'; auto: boolean; reason?: 'ended' | 'error' }
  | { type: 'START_TIMER'; key: PlaybackTimerKey; ms: number }
  | { type: 'CANCEL_TIMER'; key: PlaybackTimerKey }
  | { type: 'CANCEL_ALL_TIMERS' }

export interface PlaybackFsmTransition {
  state: PlaybackFsmState
  effects: PlaybackFsmEffect[]
}

export interface PlaybackFsmOptions {
  maxErrorRefreshes?: number
  maxConsecutiveErrors?: number
}

const DEFAULT_MAX_ERROR_REFRESHES = 2
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 5
const TIMEOUT_ERROR_RE = /timeout|deadline/i

export function createInitialPlaybackFsmState(): PlaybackFsmState {
  return {
    phase: 'idle',
    trackId: null,
    traceId: null,
    resolveStage: 'primary',
    fromCache: false,
    isRefresh: false,
    intentPlaying: false,
    enginePlaying: false,
    mediaLoadTimedOutTrackId: null,
    errorRefreshCount: 0,
    consecutiveErrorCount: 0,
    errorVisitedTrackIds: [],
  }
}

function recordErrorFailure(
  state: PlaybackFsmState,
  maxConsecutiveErrors: number
): {
  canSkip: boolean
  consecutiveErrorCount: number
  errorVisitedTrackIds: readonly string[]
} {
  const consecutiveErrorCount = state.consecutiveErrorCount + 1
  const errorVisitedTrackIds =
    state.trackId && !state.errorVisitedTrackIds.includes(state.trackId)
      ? [...state.errorVisitedTrackIds, state.trackId]
      : state.errorVisitedTrackIds
  return {
    canSkip: consecutiveErrorCount < maxConsecutiveErrors,
    consecutiveErrorCount,
    errorVisitedTrackIds,
  }
}

function enterResolveOrPrewarm(
  baseState: PlaybackFsmState,
  input: {
    trackId: string
    traceId: string
    prewarmedUrl?: string | null
    autoSkipOnError?: boolean
    isRefresh?: boolean
  },
  effects: PlaybackFsmEffect[]
): PlaybackFsmTransition {
  const isRefresh = Boolean(input.isRefresh)
  if (!isRefresh && input.prewarmedUrl) {
    effects.push(
      { type: 'MARK_TRACE', name: 'url', traceId: input.traceId },
      { type: 'SET_STATUS_KEY', key: 'player__playing_from_cache' },
      { type: 'ATTACH_RESOURCE', url: input.prewarmedUrl },
      { type: 'REFRESH_PREWARM_URL', trackId: input.trackId, traceId: input.traceId }
    )
    return {
      state: {
        ...baseState,
        phase: 'loading',
        trackId: input.trackId,
        traceId: input.traceId,
        resolveStage: 'primary',
        fromCache: true,
        isRefresh: false,
      },
      effects,
    }
  }

  effects.push({ type: 'SET_STATUS_KEY', key: 'player__resolving_primary' })
  if (input.autoSkipOnError) {
    effects.push({ type: 'START_TIMER', key: 'resolveLoad', ms: PLAYBACK_TIMER_MS.resolveLoad })
  }
  effects.push({ type: 'START_RESOLVE', trackId: input.trackId, traceId: input.traceId, isRefresh })
  return {
    state: {
      ...baseState,
      phase: 'resolving',
      trackId: input.trackId,
      traceId: input.traceId,
      resolveStage: 'primary',
      fromCache: false,
      isRefresh,
    },
    effects,
  }
}

export function transitionPlaybackFsm(
  state: PlaybackFsmState,
  event: PlaybackFsmEvent,
  opts?: PlaybackFsmOptions
): PlaybackFsmTransition {
  const maxErrorRefreshes = opts?.maxErrorRefreshes ?? DEFAULT_MAX_ERROR_REFRESHES
  const maxConsecutiveErrors = opts?.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS

  switch (event.type) {
    case 'PLAY_TRACK': {
      const fromErrorSkip = Boolean(event.fromErrorSkip)
      if (
        fromErrorSkip &&
        (state.consecutiveErrorCount >= maxConsecutiveErrors ||
          state.errorVisitedTrackIds.includes(event.trackId))
      ) {
        return {
          state: {
            ...state,
            phase: 'error_cooldown',
            trackId: event.trackId,
            traceId: null,
            resolveStage: 'primary',
            fromCache: false,
            isRefresh: false,
            intentPlaying: false,
            enginePlaying: false,
            mediaLoadTimedOutTrackId: null,
            errorRefreshCount: 0,
          },
          effects: [
            { type: 'CANCEL_ALL_TIMERS' },
            { type: 'ENGINE_STOP' },
            { type: 'SET_INTENT_PLAYING', value: false },
            { type: 'SET_ENGINE_PLAYING', value: false },
            { type: 'SET_STATUS_KEY', key: 'player__error' },
          ],
        }
      }

      const effects: PlaybackFsmEffect[] = [
        { type: 'CANCEL_ALL_TIMERS' },
        { type: 'ENGINE_STOP' },
        { type: 'SET_INTENT_PLAYING', value: true },
        { type: 'SET_ENGINE_PLAYING', value: false },
      ]
      return enterResolveOrPrewarm(
        {
          ...state,
          intentPlaying: true,
          enginePlaying: false,
          mediaLoadTimedOutTrackId: null,
          errorRefreshCount: 0,
          consecutiveErrorCount: fromErrorSkip ? state.consecutiveErrorCount : 0,
          errorVisitedTrackIds: fromErrorSkip ? state.errorVisitedTrackIds : [],
        },
        event,
        effects
      )
    }

    case 'RESOLVE_REQUEST': {
      if (!state.intentPlaying) return { state, effects: [] }
      if (state.phase === 'resolving' && state.trackId === event.trackId) {
        return { state, effects: [] }
      }
      const sameTrackRefresh = Boolean(event.isRefresh) && state.trackId === event.trackId
      const effects: PlaybackFsmEffect[] = [{ type: 'CANCEL_ALL_TIMERS' }]
      return enterResolveOrPrewarm(
        {
          ...state,
          mediaLoadTimedOutTrackId: sameTrackRefresh ? state.mediaLoadTimedOutTrackId : null,
          errorRefreshCount: sameTrackRefresh ? state.errorRefreshCount : 0,
        },
        event,
        effects
      )
    }

    case 'RESOLVE_STAGE': {
      if (state.phase !== 'resolving' || !state.intentPlaying || !event.traceId || event.traceId !== state.traceId) {
        return { state, effects: [] }
      }
      return {
        state: { ...state, resolveStage: event.stage },
        effects: [
          {
            type: 'SET_STATUS_KEY',
            key: event.stage === 'alternatives' ? 'player__resolving_alternatives' : 'player__resolving_primary',
          },
        ],
      }
    }

    case 'RESOLVE_SUCCEEDED': {
      if (state.phase !== 'resolving' || !state.intentPlaying || !event.traceId || event.traceId !== state.traceId) {
        return { state, effects: [] }
      }
      const fromCache = Boolean(event.fromCache)
      return {
        state: { ...state, phase: 'loading', fromCache },
        effects: [
          { type: 'CANCEL_TIMER', key: 'resolveLoad' },
          { type: 'MARK_TRACE', name: 'url', traceId: event.traceId },
          { type: 'SET_STATUS_KEY', key: fromCache ? 'player__playing_from_cache' : 'player__buffering_play' },
          { type: 'ATTACH_RESOURCE', url: event.url },
        ],
      }
    }

    case 'RESOLVE_FAILED': {
      if (state.phase !== 'resolving' || !state.intentPlaying || !event.traceId || event.traceId !== state.traceId) {
        return { state, effects: [] }
      }
      const isTimeout = event.isTimeout ?? TIMEOUT_ERROR_RE.test(event.message)
      const effects: PlaybackFsmEffect[] = [
        { type: 'CANCEL_TIMER', key: 'resolveLoad' },
        { type: 'MARK_TRACE', name: 'resolve-error', traceId: event.traceId },
        { type: 'SET_ENGINE_PLAYING', value: false },
      ]
      const failure = recordErrorFailure(state, maxConsecutiveErrors)
      const willAutoSkip = Boolean(event.autoSkipOnError) && failure.canSkip
      if (isTimeout) {
        if (willAutoSkip) {
          effects.push(
            { type: 'SET_STATUS_KEY', key: 'player__resolve_timeout_skip' },
            { type: 'EMIT_PLAYER_ERROR' },
            { type: 'START_TIMER', key: 'resolveTimeoutSkip', ms: PLAYBACK_TIMER_MS.resolveTimeoutSkip }
          )
        } else {
          effects.push(
            { type: 'SET_INTENT_PLAYING', value: false },
            { type: 'SET_STATUS_KEY', key: 'player__resolve_timeout' },
            { type: 'EMIT_PLAYER_ERROR' }
          )
        }
      } else {
        if (!willAutoSkip) {
          effects.push({ type: 'SET_INTENT_PLAYING', value: false })
        }
        effects.push({ type: 'SET_STATUS_RAW', text: event.message }, { type: 'EMIT_PLAYER_ERROR' })
        if (willAutoSkip) {
          effects.push({ type: 'START_TIMER', key: 'resolveErrorSkip', ms: PLAYBACK_TIMER_MS.resolveErrorSkip })
        }
      }
      return {
        state: {
          ...state,
          phase: 'error_cooldown',
          intentPlaying: willAutoSkip,
          enginePlaying: false,
          consecutiveErrorCount: failure.consecutiveErrorCount,
          errorVisitedTrackIds: failure.errorVisitedTrackIds,
        },
        effects,
      }
    }

    case 'AUDIO_LOADSTART': {
      if (!state.intentPlaying) return { state, effects: [] }
      const effects: PlaybackFsmEffect[] = []
      if (event.autoSkipOnError) {
        effects.push({ type: 'START_TIMER', key: 'mediaLoad', ms: PLAYBACK_TIMER_MS.mediaLoad })
      }
      if (!state.fromCache) {
        effects.push({ type: 'SET_STATUS_KEY', key: 'player__buffering_play' })
      }
      return {
        state: { ...state, phase: state.phase === 'resolving' ? 'resolving' : 'loading' },
        effects,
      }
    }

    case 'AUDIO_LOADEDDATA': {
      if (!state.intentPlaying || state.fromCache) return { state, effects: [] }
      return {
        state,
        effects: [{ type: 'SET_STATUS_KEY', key: 'player__buffering_play' }],
      }
    }

    case 'AUDIO_PLAYING': {
      if (!state.intentPlaying) {
        return {
          state: { ...state, enginePlaying: false },
          effects: [
            { type: 'CANCEL_TIMER', key: 'mediaLoad' },
            { type: 'ENGINE_PAUSE' },
            { type: 'SET_ENGINE_PLAYING', value: false },
          ],
        }
      }
      const effects: PlaybackFsmEffect[] = [{ type: 'CANCEL_TIMER', key: 'mediaLoad' }]
      if (state.phase === 'resolving') {
        effects.push({ type: 'CANCEL_TIMER', key: 'resolveLoad' })
      }
      effects.push(
        { type: 'SET_ENGINE_PLAYING', value: true },
        { type: 'SET_STATUS_KEY', key: 'player__playing' }
      )
      return {
        state: {
          ...state,
          phase: 'playing',
          enginePlaying: true,
          consecutiveErrorCount: 0,
          errorVisitedTrackIds: [],
        },
        effects,
      }
    }

    case 'AUDIO_WAITING': {
      if (!state.intentPlaying) return { state, effects: [] }
      return {
        state: { ...state, phase: state.phase === 'resolving' ? 'resolving' : 'buffering' },
        effects: [{ type: 'SET_STATUS_KEY', key: 'player__buffering' }],
      }
    }

    case 'AUDIO_PAUSED': {
      const effects: PlaybackFsmEffect[] = [{ type: 'SET_ENGINE_PLAYING', value: false }]
      if (!state.intentPlaying && state.phase !== 'stopped' && state.phase !== 'error_cooldown') {
        effects.push({ type: 'SET_STATUS_KEY', key: 'player__paused' })
      }
      const nextPhase =
        !state.intentPlaying && (state.phase === 'playing' || state.phase === 'buffering') ? 'paused' : state.phase
      return {
        state: { ...state, phase: nextPhase, enginePlaying: false },
        effects,
      }
    }

    case 'AUDIO_EMPTIED': {
      return {
        state: { ...state, enginePlaying: false },
        effects: [
          { type: 'CANCEL_TIMER', key: 'mediaLoad' },
          { type: 'CANCEL_TIMER', key: 'mediaErrorSkip' },
          { type: 'SET_ENGINE_PLAYING', value: false },
        ],
      }
    }

    case 'AUDIO_ENDED': {
      return {
        state: { ...state, phase: 'idle', enginePlaying: false },
        effects: [
          { type: 'CANCEL_TIMER', key: 'mediaLoad' },
          { type: 'CANCEL_TIMER', key: 'mediaErrorSkip' },
          { type: 'SET_ENGINE_PLAYING', value: false },
          { type: 'SET_STATUS_KEY', key: 'player__end' },
          { type: 'SKIP_NEXT', auto: true, reason: 'ended' },
        ],
      }
    }

    case 'AUDIO_ERROR': {
      if (!state.trackId || !state.intentPlaying || event.code === 1) {
        return { state, effects: [] }
      }
      const effects: PlaybackFsmEffect[] = [
        { type: 'CANCEL_TIMER', key: 'mediaLoad' },
        { type: 'SET_ENGINE_PLAYING', value: false },
      ]
      if (state.errorRefreshCount < maxErrorRefreshes) {
        const nextCount = state.errorRefreshCount + 1
        if (event.traceId) {
          if (event.autoSkipOnError) {
            effects.push({ type: 'START_TIMER', key: 'resolveLoad', ms: PLAYBACK_TIMER_MS.resolveLoad })
          }
          effects.push(
            { type: 'START_RESOLVE', trackId: state.trackId, traceId: event.traceId, isRefresh: true },
            { type: 'SET_STATUS_KEY', key: 'player__refresh_url' }
          )
          return {
            state: {
              ...state,
              phase: 'resolving',
              traceId: event.traceId,
              resolveStage: 'primary',
              fromCache: false,
              isRefresh: true,
              enginePlaying: false,
              errorRefreshCount: nextCount,
            },
            effects,
          }
        }
        const leavingResolving = state.phase === 'resolving'
        if (leavingResolving) {
          effects.push({ type: 'CANCEL_TIMER', key: 'resolveLoad' })
        }
        effects.push(
          { type: 'REQUEST_RESOLVE', trackId: state.trackId, isRefresh: true },
          { type: 'SET_STATUS_KEY', key: 'player__refresh_url' }
        )
        return {
          state: {
            ...state,
            phase: 'loading',
            traceId: leavingResolving ? null : state.traceId,
            isRefresh: true,
            enginePlaying: false,
            errorRefreshCount: nextCount,
          },
          effects,
        }
      }

      const failure = recordErrorFailure(state, maxConsecutiveErrors)
      const willAutoSkip = Boolean(event.autoSkipOnError) && failure.canSkip
      if (willAutoSkip) {
        if (event.documentHidden) {
          effects.push({ type: 'SKIP_NEXT', auto: true, reason: 'error' })
        } else {
          effects.push(
            { type: 'SET_STATUS_KEY', key: 'player__error' },
            { type: 'START_TIMER', key: 'mediaErrorSkip', ms: PLAYBACK_TIMER_MS.mediaErrorSkip }
          )
        }
      } else {
        effects.push(
          { type: 'SET_INTENT_PLAYING', value: false },
          { type: 'SET_STATUS_KEY', key: 'player__error' }
        )
      }
      return {
        state: {
          ...state,
          phase: 'error_cooldown',
          intentPlaying: willAutoSkip,
          enginePlaying: false,
          consecutiveErrorCount: failure.consecutiveErrorCount,
          errorVisitedTrackIds: failure.errorVisitedTrackIds,
        },
        effects,
      }
    }

    case 'TRACK_CHANGED': {
      if (event.trackId === null) {
        return {
          state: {
            ...state,
            phase: 'idle',
            trackId: null,
            traceId: null,
            resolveStage: 'primary',
            fromCache: false,
            isRefresh: false,
            enginePlaying: false,
            mediaLoadTimedOutTrackId: null,
            errorRefreshCount: 0,
            consecutiveErrorCount: 0,
            errorVisitedTrackIds: [],
          },
          effects: [{ type: 'CANCEL_ALL_TIMERS' }],
        }
      }
      return {
        state: {
          ...state,
          trackId: event.trackId,
          fromCache: false,
          isRefresh: false,
          mediaLoadTimedOutTrackId: null,
          errorRefreshCount: 0,
        },
        effects: [
          { type: 'CANCEL_TIMER', key: 'mediaLoad' },
          { type: 'CANCEL_TIMER', key: 'mediaErrorSkip' },
        ],
      }
    }

    case 'USER_PLAY': {
      if (!state.trackId) return { state, effects: [] }
      const effects: PlaybackFsmEffect[] = [
        { type: 'CANCEL_TIMER', key: 'resolveTimeoutSkip' },
        { type: 'CANCEL_TIMER', key: 'resolveErrorSkip' },
        { type: 'CANCEL_TIMER', key: 'mediaErrorSkip' },
        { type: 'SET_INTENT_PLAYING', value: true },
      ]
      const nextState: PlaybackFsmState = {
        ...state,
        intentPlaying: true,
        consecutiveErrorCount: 0,
        errorVisitedTrackIds: [],
      }
      if (event.isEngineEmpty) {
        if (state.phase === 'resolving') {
          return { state: nextState, effects }
        }
        if (event.traceId) {
          return enterResolveOrPrewarm(
            nextState,
            {
              trackId: state.trackId,
              traceId: event.traceId,
              prewarmedUrl: event.prewarmedUrl,
              autoSkipOnError: event.autoSkipOnError,
              isRefresh: false,
            },
            effects
          )
        }
        effects.push({ type: 'REQUEST_RESOLVE', trackId: state.trackId, isRefresh: false })
        return { state: nextState, effects }
      }
      effects.push({ type: 'ENGINE_PLAY' })
      return {
        state: {
          ...nextState,
          phase:
            state.phase === 'resolving' || state.phase === 'loading'
              ? state.phase
              : state.enginePlaying
                ? 'playing'
                : 'loading',
        },
        effects,
      }
    }

    case 'USER_PAUSE': {
      return {
        state: {
          ...state,
          phase: 'paused',
          traceId: null,
          intentPlaying: false,
          enginePlaying: false,
          consecutiveErrorCount: 0,
          errorVisitedTrackIds: [],
        },
        effects: [
          { type: 'CANCEL_ALL_TIMERS' },
          { type: 'SET_INTENT_PLAYING', value: false },
          { type: 'ENGINE_PAUSE' },
          { type: 'SET_ENGINE_PLAYING', value: false },
          { type: 'SET_STATUS_KEY', key: 'player__paused' },
        ],
      }
    }

    case 'USER_STOP': {
      return {
        state: {
          ...state,
          phase: 'stopped',
          traceId: null,
          fromCache: false,
          isRefresh: false,
          intentPlaying: false,
          enginePlaying: false,
          consecutiveErrorCount: 0,
          errorVisitedTrackIds: [],
        },
        effects: [
          { type: 'CANCEL_ALL_TIMERS' },
          { type: 'RESET_TRACE' },
          { type: 'SET_INTENT_PLAYING', value: false },
          { type: 'CLEAR_PREWARM' },
          { type: 'ENGINE_STOP' },
          { type: 'SET_ENGINE_PLAYING', value: false },
          { type: 'EMIT_PLAYER_STOP' },
          { type: 'SET_STATUS_KEY', key: 'player__stopped' },
        ],
      }
    }

    case 'QUEUE_ENDED': {
      return {
        state: {
          ...state,
          phase: 'idle',
          traceId: null,
          intentPlaying: false,
          enginePlaying: false,
          consecutiveErrorCount: 0,
          errorVisitedTrackIds: [],
        },
        effects: [
          { type: 'CANCEL_ALL_TIMERS' },
          { type: 'SET_INTENT_PLAYING', value: false },
        ],
      }
    }

    case 'TIMER_FIRED': {
      switch (event.key) {
        case 'resolveLoad': {
          if (!state.intentPlaying || state.phase !== 'resolving') return { state, effects: [] }
          const failure = recordErrorFailure(state, maxConsecutiveErrors)
          if (!failure.canSkip) {
            return {
              state: {
                ...state,
                phase: 'error_cooldown',
                intentPlaying: false,
                enginePlaying: false,
                consecutiveErrorCount: failure.consecutiveErrorCount,
                errorVisitedTrackIds: failure.errorVisitedTrackIds,
              },
              effects: [
                { type: 'CANCEL_ALL_TIMERS' },
                { type: 'SET_INTENT_PLAYING', value: false },
                { type: 'SET_ENGINE_PLAYING', value: false },
                { type: 'SET_STATUS_KEY', key: 'player__resolve_timeout' },
              ],
            }
          }
          return {
            state: {
              ...state,
              consecutiveErrorCount: failure.consecutiveErrorCount,
              errorVisitedTrackIds: failure.errorVisitedTrackIds,
            },
            effects: [{ type: 'SKIP_NEXT', auto: true, reason: 'error' }],
          }
        }
        case 'resolveTimeoutSkip':
        case 'resolveErrorSkip': {
          if (!state.intentPlaying || state.phase !== 'error_cooldown') return { state, effects: [] }
          return { state, effects: [{ type: 'SKIP_NEXT', auto: true, reason: 'error' }] }
        }
        case 'mediaLoad': {
          if (!state.intentPlaying) {
            return { state: { ...state, mediaLoadTimedOutTrackId: null }, effects: [] }
          }
          if (!state.trackId) return { state, effects: [] }
          if (state.mediaLoadTimedOutTrackId === state.trackId) {
            const failure = recordErrorFailure(state, maxConsecutiveErrors)
            if (!failure.canSkip) {
              return {
                state: {
                  ...state,
                  phase: 'error_cooldown',
                  intentPlaying: false,
                  enginePlaying: false,
                  mediaLoadTimedOutTrackId: null,
                  consecutiveErrorCount: failure.consecutiveErrorCount,
                  errorVisitedTrackIds: failure.errorVisitedTrackIds,
                },
                effects: [
                  { type: 'CANCEL_ALL_TIMERS' },
                  { type: 'SET_INTENT_PLAYING', value: false },
                  { type: 'SET_ENGINE_PLAYING', value: false },
                  { type: 'SET_STATUS_KEY', key: 'player__error' },
                ],
              }
            }
            return {
              state: {
                ...state,
                mediaLoadTimedOutTrackId: null,
                consecutiveErrorCount: failure.consecutiveErrorCount,
                errorVisitedTrackIds: failure.errorVisitedTrackIds,
              },
              effects: [{ type: 'SKIP_NEXT', auto: true, reason: 'error' }],
            }
          }
          const leavingResolving = state.phase === 'resolving'
          const effects: PlaybackFsmEffect[] = []
          if (leavingResolving) {
            effects.push({ type: 'CANCEL_TIMER', key: 'resolveLoad' })
          }
          effects.push({ type: 'REQUEST_RESOLVE', trackId: state.trackId, isRefresh: true })
          return {
            state: {
              ...state,
              phase: leavingResolving ? 'loading' : state.phase,
              traceId: leavingResolving ? null : state.traceId,
              mediaLoadTimedOutTrackId: state.trackId,
              isRefresh: true,
            },
            effects,
          }
        }
        case 'mediaErrorSkip': {
          if (event.trackId !== undefined && event.trackId !== state.trackId) return { state, effects: [] }
          if (!state.intentPlaying || state.phase !== 'error_cooldown') return { state, effects: [] }
          return { state, effects: [{ type: 'SKIP_NEXT', auto: true, reason: 'error' }] }
        }
      }
    }
  }
}

export interface TimerRegistry {
  schedule(key: PlaybackTimerKey, ms: number, cb: () => void): void
  cancel(key: PlaybackTimerKey): void
  cancelAll(): void
  has(key: PlaybackTimerKey): boolean
}

export function createTimerRegistry(
  timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
): TimerRegistry {
  const handles = new Map<PlaybackTimerKey, ReturnType<typeof setTimeout>>()

  const cancel = (key: PlaybackTimerKey) => {
    const handle = handles.get(key)
    if (handle === undefined) return
    handles.delete(key)
    timers.clearTimeout(handle)
  }

  const schedule = (key: PlaybackTimerKey, ms: number, cb: () => void) => {
    cancel(key)
    let fired = false
    const handle = timers.setTimeout(() => {
      fired = true
      handles.delete(key)
      cb()
    }, ms)
    if (!fired) handles.set(key, handle)
  }

  const cancelAll = () => {
    const active = [...handles.values()]
    handles.clear()
    for (const handle of active) {
      timers.clearTimeout(handle)
    }
  }

  const has = (key: PlaybackTimerKey) => handles.has(key)

  return { schedule, cancel, cancelAll, has }
}
