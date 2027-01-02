import { settingState } from '@/modules/setting/store/state'
import { i18n } from '@/plugins/i18n'
import { clearPrewarm, isEmpty, setAutoplayBlockedHandler, setPause, setPlay, setResource, setStop } from '@/plugins/player'

import { peekPrewarmedUrl } from '../init/preloadNextMusic'
import { beginTrace, isCurrentTrace, markTrace, resetTrace } from '../trace'
import * as commit from './commit'
import { playerEvent } from './event'
import {
  PLAYBACK_TIMER_MS,
  createInitialPlaybackFsmState,
  createTimerRegistry,
  transitionPlaybackFsm,
  type PlaybackFsmEffect,
  type PlaybackFsmEvent,
  type PlaybackFsmState,
} from './playbackFsm'
import { getMusicUrl } from './playerRemoteAction'
import { playerState } from './state'

const NON_RETRYABLE_RESOLVE_ERROR_RE = /source not found|No eligible|Get url failed|timeout|deadline/i

const resolveStatusKey = (key: string): string | null => {
  switch (key) {
    case 'player__resolving_primary':
      return i18n.t('player__resolving_primary')
    case 'player__resolving_alternatives':
      return i18n.t('player__resolving_alternatives')
    case 'player__playing_from_cache':
      return i18n.t('player__playing_from_cache')
    case 'player__buffering_play':
      return i18n.t('player__buffering_play')
    case 'player__playing':
      return i18n.t('player__playing')
    case 'player__buffering':
      return i18n.t('player__buffering')
    case 'player__paused':
      return i18n.t('player__paused')
    case 'player__stopped':
      return i18n.t('player__stopped')
    case 'player__end':
      return i18n.t('player__end')
    case 'player__refresh_url':
      return i18n.t('player__refresh_url')
    case 'player__error':
      return i18n.t('player__error')
    case 'player__resolve_timeout_skip':
      return i18n.t('player__resolve_timeout_skip')
    case 'player__resolve_timeout':
      return i18n.t('player__resolve_timeout')
    default:
      return null
  }
}

export type SkipNextHandler = (isAuto: boolean, isErrorSkip?: boolean) => void | Promise<void>

export function createPlaybackDriver() {
  let state: PlaybackFsmState = createInitialPlaybackFsmState()
  const timers = createTimerRegistry()
  let skipNextHandler: SkipNextHandler | null = null
  let offlineRecoveryTrackId: string | null = null

  const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false)

  const isAutoSkipOnError = () => Boolean(settingState.setting['player.autoSkipOnError']) && isOnline()

  const isStaleResolve = (trackId: string, traceId: string) =>
    !isCurrentTrace(traceId) ||
    !state.intentPlaying ||
    state.phase !== 'resolving' ||
    state.traceId !== traceId ||
    state.trackId !== trackId

  const runResolve = (musicInfo: Koda.Music.MusicInfo, traceId: string, isRefresh: boolean, isRetryed = false) => {
    void getMusicUrl({ musicInfo, isRefresh, traceId }).then(
      (result) => {
        if (isStaleResolve(musicInfo.id, traceId)) return
        dispatch({
          type: 'RESOLVE_SUCCEEDED',
          traceId,
          url: result.url,
          fromCache: result.isFromCache,
        })
      },
      (err: unknown) => {
        if (isStaleResolve(musicInfo.id, traceId)) return
        const message = err instanceof Error ? err.message : String(err)
        if (!isRetryed && !NON_RETRYABLE_RESOLVE_ERROR_RE.test(message)) {
          dispatch({ type: 'RESOLVE_STAGE', traceId, stage: 'primary' })
          if (isAutoSkipOnError()) {
            const scheduledTrackId = state.trackId
            timers.schedule('resolveLoad', PLAYBACK_TIMER_MS.resolveLoad, () => {
              dispatch({ type: 'TIMER_FIRED', key: 'resolveLoad', trackId: scheduledTrackId })
            })
          }
          runResolve(musicInfo, traceId, true, true)
          return
        }
        dispatch({
          type: 'RESOLVE_FAILED',
          traceId,
          message,
          autoSkipOnError: isAutoSkipOnError(),
        })
      }
    )
  }

  const applyEffect = (effect: PlaybackFsmEffect) => {
    switch (effect.type) {
      case 'SET_INTENT_PLAYING':
        commit.setPlaying(effect.value)
        break
      case 'SET_ENGINE_PLAYING':
        commit.setPlayerPlaying(effect.value)
        break
      case 'SET_STATUS_KEY': {
        const text = resolveStatusKey(effect.key)
        if (text !== null) commit.setStatusText(text)
        break
      }
      case 'SET_STATUS_RAW':
        commit.setStatusText(effect.text)
        break
      case 'START_RESOLVE': {
        const playMusicInfo = playerState.playMusicInfo
        if (!playMusicInfo || playMusicInfo.musicInfo.id !== effect.trackId) break
        runResolve(playMusicInfo.musicInfo, effect.traceId, effect.isRefresh)
        break
      }
      case 'REQUEST_RESOLVE': {
        const playMusicInfo = playerState.playMusicInfo
        if (!playMusicInfo || playMusicInfo.musicInfo.id !== effect.trackId) break
        const prewarmedUrl = !effect.isRefresh ? peekPrewarmedUrl(effect.trackId) : null
        const traceId = beginTrace()
        dispatch({
          type: 'RESOLVE_REQUEST',
          trackId: effect.trackId,
          traceId,
          prewarmedUrl,
          autoSkipOnError: isAutoSkipOnError(),
          isRefresh: effect.isRefresh,
        })
        break
      }
      case 'REFRESH_PREWARM_URL': {
        const playMusicInfo = playerState.playMusicInfo
        if (!playMusicInfo || playMusicInfo.musicInfo.id !== effect.trackId) break
        void getMusicUrl({ musicInfo: playMusicInfo.musicInfo, isRefresh: false, traceId: effect.traceId }).catch(
          () => {}
        )
        break
      }
      case 'ATTACH_RESOURCE':
        setResource(effect.url)
        break
      case 'ENGINE_PLAY':
        setPlay()
        break
      case 'ENGINE_PAUSE':
        setPause()
        break
      case 'ENGINE_STOP':
        setStop()
        break
      case 'CLEAR_PREWARM':
        clearPrewarm()
        break
      case 'RESET_TRACE':
        resetTrace()
        break
      case 'MARK_TRACE':
        markTrace(effect.name, effect.traceId)
        break
      case 'EMIT_PLAYER_ERROR':
        playerEvent.error()
        break
      case 'EMIT_PLAYER_STOP':
        playerEvent.stop()
        break
      case 'SKIP_NEXT':
        if (skipNextHandler) void skipNextHandler(effect.auto, effect.reason === 'error')
        break
      case 'START_TIMER': {
        const scheduledTrackId = state.trackId
        timers.schedule(effect.key, effect.ms, () => {
          dispatch({ type: 'TIMER_FIRED', key: effect.key, trackId: scheduledTrackId })
        })
        break
      }
      case 'CANCEL_TIMER':
        timers.cancel(effect.key)
        break
      case 'CANCEL_ALL_TIMERS':
        timers.cancelAll()
        break
    }
  }

  const dispatch = (event: PlaybackFsmEvent) => {
    if (event.type === 'USER_PAUSE' || event.type === 'USER_STOP' || event.type === 'TRACK_CHANGED') {
      offlineRecoveryTrackId = null
    }
    let effectiveEvent = event
    if ((event.type === 'AUDIO_ERROR' || event.type === 'RESOLVE_FAILED') && !isOnline()) {
      offlineRecoveryTrackId = state.trackId
      effectiveEvent = { ...event, autoSkipOnError: false }
    }
    const result = transitionPlaybackFsm(state, effectiveEvent)
    state = result.state
    for (const effect of result.effects) {
      applyEffect(effect)
    }
    if (offlineRecoveryTrackId && (event.type === 'AUDIO_ERROR' || event.type === 'RESOLVE_FAILED') && !isOnline()) {
      commit.setStatusText('网络已断开，恢复后将自动续播')
    }
  }

  setAutoplayBlockedHandler(() => {
    if (state.intentPlaying) {
      dispatch({ type: 'USER_PAUSE' })
    }
  })

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      if (!offlineRecoveryTrackId) return
      const playMusicInfo = playerState.playMusicInfo
      const targetId = offlineRecoveryTrackId
      offlineRecoveryTrackId = null
      if (!playMusicInfo || playMusicInfo.musicInfo.id !== targetId) return
      if (!state.intentPlaying && state.phase !== 'error_cooldown') return
      const traceId = beginTrace()
      dispatch({
        type: 'PLAY_TRACK',
        trackId: playMusicInfo.musicInfo.id,
        traceId,
        prewarmedUrl: null,
        autoSkipOnError: isAutoSkipOnError(),
        isRefresh: true,
      })
    })
  }

  const startTrackPlayback = (musicInfo: Koda.Music.MusicInfo, fromErrorSkip = false) => {
    const prewarmedUrl = peekPrewarmedUrl(musicInfo.id)
    const traceId = beginTrace()
    dispatch({
      type: 'PLAY_TRACK',
      trackId: musicInfo.id,
      traceId,
      prewarmedUrl,
      autoSkipOnError: isAutoSkipOnError(),
      fromErrorSkip,
    })
  }

  const requestMusicUrl = (musicInfo: Koda.Music.MusicInfo, isRefresh = false) => {
    if (!state.intentPlaying) return
    if (state.phase === 'resolving' && state.trackId === musicInfo.id) return
    const prewarmedUrl = !isRefresh ? peekPrewarmedUrl(musicInfo.id) : null
    const traceId = beginTrace()
    dispatch({
      type: 'RESOLVE_REQUEST',
      trackId: musicInfo.id,
      traceId,
      prewarmedUrl,
      autoSkipOnError: isAutoSkipOnError(),
      isRefresh,
    })
  }

  const handlePlayCommand = () => {
    const playMusicInfo = playerState.playMusicInfo
    if (!playMusicInfo) return
    if (state.trackId !== playMusicInfo.musicInfo.id) {
      dispatch({ type: 'TRACK_CHANGED', trackId: playMusicInfo.musicInfo.id })
    }
    if (isEmpty()) {
      if (state.phase === 'resolving') {
        dispatch({ type: 'USER_PLAY', isEngineEmpty: true })
        return
      }
      const prewarmedUrl = peekPrewarmedUrl(playMusicInfo.musicInfo.id)
      const traceId = beginTrace()
      dispatch({
        type: 'USER_PLAY',
        isEngineEmpty: true,
        traceId,
        prewarmedUrl,
        autoSkipOnError: isAutoSkipOnError(),
      })
      return
    }
    dispatch({ type: 'USER_PLAY', isEngineEmpty: false })
  }

  const handlePauseCommand = () => {
    dispatch({ type: 'USER_PAUSE' })
  }

  const handleStopCommand = () => {
    dispatch({ type: 'USER_STOP' })
  }

  const handleQueueEnded = () => {
    dispatch({ type: 'QUEUE_ENDED' })
  }

  const handleTrackChanged = (trackId: string | null) => {
    dispatch({ type: 'TRACK_CHANGED', trackId })
  }

  const setSkipNextHandler = (fn: SkipNextHandler) => {
    skipNextHandler = fn
  }

  const getState = (): PlaybackFsmState => state

  return {
    getState,
    dispatch,
    startTrackPlayback,
    requestMusicUrl,
    handlePlayCommand,
    handlePauseCommand,
    handleStopCommand,
    handleQueueEnded,
    handleTrackChanged,
    setSkipNextHandler,
  }
}

export const playbackDriver = createPlaybackDriver()
