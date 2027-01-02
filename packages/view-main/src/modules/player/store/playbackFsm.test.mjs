import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PLAYBACK_TIMER_MS,
  createInitialPlaybackFsmState,
  createTimerRegistry,
  transitionPlaybackFsm,
} from './playbackFsm.ts'

test('PLAY_TRACK enters resolving, cancels old timers, stops engine, and arms 12s resolveLoad timer when autoSkipOnError', () => {
  const s0 = createInitialPlaybackFsmState()
  const r = transitionPlaybackFsm(s0, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  })
  assert.equal(r.state.phase, 'resolving')
  assert.equal(r.state.trackId, 't1')
  assert.equal(r.state.traceId, 'tr1')
  assert.equal(r.state.intentPlaying, true)
  assert.equal(r.state.enginePlaying, false)
  assert.equal(r.state.fromCache, false)
  assert.equal(r.state.resolveStage, 'primary')
  assert.ok(r.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(r.effects.some((e) => e.type === 'ENGINE_STOP'))
  assert.ok(r.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad' && e.ms === 12000))
  assert.ok(r.effects.some((e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr1'))
})

test('PLAY_TRACK without autoSkipOnError does not arm resolveLoad timer', () => {
  const s0 = createInitialPlaybackFsmState()
  const r = transitionPlaybackFsm(s0, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: false,
  })
  assert.equal(r.state.phase, 'resolving')
  assert.ok(!r.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad'))
})

test('PLAY_TRACK with prewarmedUrl enters loading from cache without arming resolveLoad', () => {
  const s0 = createInitialPlaybackFsmState()
  const r = transitionPlaybackFsm(s0, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr-prewarm',
    prewarmedUrl: 'http://cached',
    autoSkipOnError: true,
  })
  assert.equal(r.state.phase, 'loading')
  assert.equal(r.state.fromCache, true)
  assert.equal(r.state.intentPlaying, true)
  assert.ok(r.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(r.effects.some((e) => e.type === 'ENGINE_STOP'))
  assert.ok(r.effects.some((e) => e.type === 'ATTACH_RESOURCE' && e.url === 'http://cached'))
  assert.ok(
    r.effects.some((e) => e.type === 'REFRESH_PREWARM_URL' && e.trackId === 't1' && e.traceId === 'tr-prewarm')
  )
  assert.ok(r.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__playing_from_cache'))
  assert.ok(r.effects.some((e) => e.type === 'MARK_TRACE' && e.name === 'url' && e.traceId === 'tr-prewarm'))
  assert.ok(!r.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad'))
  assert.ok(!r.effects.some((e) => e.type === 'START_RESOLVE'))
})

test('PLAY_TRACK on same trackId while playing (singleLoop replay) transitions synchronously to resolving', () => {
  const sPlaying = {
    ...createInitialPlaybackFsmState(),
    phase: 'playing',
    trackId: 't1',
    traceId: 'tr-old',
    intentPlaying: true,
    enginePlaying: true,
    errorRefreshCount: 2,
    mediaLoadTimedOutTrackId: 't1',
  }
  const r = transitionPlaybackFsm(sPlaying, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr-new',
    autoSkipOnError: true,
  })
  assert.equal(r.state.phase, 'resolving')
  assert.equal(r.state.trackId, 't1')
  assert.equal(r.state.traceId, 'tr-new')
  assert.equal(r.state.enginePlaying, false)
  assert.equal(r.state.errorRefreshCount, 0)
  assert.equal(r.state.mediaLoadTimedOutTrackId, null)
  assert.ok(r.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(r.effects.some((e) => e.type === 'ENGINE_STOP'))
  assert.ok(r.effects.some((e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr-new'))
})

test('RESOLVE_REQUEST rejects when !intentPlaying or resolving same trackId, and refreshes during playing/loading', () => {
  const sStopped = createInitialPlaybackFsmState()
  const rStopped = transitionPlaybackFsm(sStopped, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  })
  assert.equal(rStopped.state, sStopped)
  assert.deepEqual(rStopped.effects, [])

  const sResolving = transitionPlaybackFsm(sStopped, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  }).state
  const rDup = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr2',
    autoSkipOnError: true,
  })
  assert.equal(rDup.state, sResolving)
  assert.deepEqual(rDup.effects, [])

  const sPlaying = {
    ...sResolving,
    phase: 'playing',
    enginePlaying: true,
    errorRefreshCount: 1,
    mediaLoadTimedOutTrackId: 't1',
  }
  const rRefreshPlaying = transitionPlaybackFsm(sPlaying, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr-ref-1',
    isRefresh: true,
    autoSkipOnError: true,
  })
  assert.equal(rRefreshPlaying.state.phase, 'resolving')
  assert.equal(rRefreshPlaying.state.traceId, 'tr-ref-1')
  assert.equal(rRefreshPlaying.state.isRefresh, true)
  assert.equal(rRefreshPlaying.state.errorRefreshCount, 1)
  assert.equal(rRefreshPlaying.state.mediaLoadTimedOutTrackId, 't1')
  assert.ok(rRefreshPlaying.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(
    rRefreshPlaying.effects.some(
      (e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr-ref-1' && e.isRefresh === true
    )
  )

  const sLoading = { ...sResolving, phase: 'loading', errorRefreshCount: 1 }
  const rRefreshLoading = transitionPlaybackFsm(sLoading, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr-ref-2',
    isRefresh: true,
    prewarmedUrl: 'http://should-ignore-on-refresh',
    autoSkipOnError: true,
  })
  assert.equal(rRefreshLoading.state.phase, 'resolving')
  assert.equal(rRefreshLoading.state.traceId, 'tr-ref-2')
  assert.equal(rRefreshLoading.state.isRefresh, true)
  assert.ok(!rRefreshLoading.effects.some((e) => e.type === 'ATTACH_RESOURCE'))
})

test('stale traceId on RESOLVE_STAGE / RESOLVE_SUCCEEDED / RESOLVE_FAILED is strictly a no-op', () => {
  const sResolving = transitionPlaybackFsm(createInitialPlaybackFsmState(), {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr-active',
    autoSkipOnError: true,
  }).state

  for (const event of [
    { type: 'RESOLVE_STAGE', traceId: 'tr-stale', stage: 'alternatives' },
    { type: 'RESOLVE_SUCCEEDED', traceId: 'tr-stale', url: 'http://stale' },
    { type: 'RESOLVE_FAILED', traceId: 'tr-stale', message: 'boom', autoSkipOnError: true },
  ]) {
    const r = transitionPlaybackFsm(sResolving, event)
    assert.equal(r.state, sResolving)
    assert.deepEqual(r.effects, [])
  }
})

test('matching traceId updates resolve stage, attaches resource on success, and arms timeout vs error skip on failure', () => {
  const sResolving = transitionPlaybackFsm(createInitialPlaybackFsmState(), {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  }).state

  const rStageAlt = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_STAGE',
    traceId: 'tr1',
    stage: 'alternatives',
  })
  assert.equal(rStageAlt.state.resolveStage, 'alternatives')
  assert.ok(rStageAlt.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__resolving_alternatives'))

  const rStagePri = transitionPlaybackFsm(rStageAlt.state, {
    type: 'RESOLVE_STAGE',
    traceId: 'tr1',
    stage: 'primary',
  })
  assert.equal(rStagePri.state.resolveStage, 'primary')
  assert.ok(rStagePri.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__resolving_primary'))

  const rOk = transitionPlaybackFsm(rStagePri.state, {
    type: 'RESOLVE_SUCCEEDED',
    traceId: 'tr1',
    url: 'http://audio.example/1.mp3',
    fromCache: true,
  })
  assert.equal(rOk.state.phase, 'loading')
  assert.equal(rOk.state.fromCache, true)
  assert.ok(rOk.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveLoad'))
  assert.ok(rOk.effects.some((e) => e.type === 'ATTACH_RESOURCE' && e.url === 'http://audio.example/1.mp3'))
  assert.ok(rOk.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__playing_from_cache'))

  const rTimeout = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr1',
    message: 'request timeout',
    autoSkipOnError: true,
  })
  assert.equal(rTimeout.state.phase, 'error_cooldown')
  assert.ok(rTimeout.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveLoad'))
  assert.ok(rTimeout.effects.some((e) => e.type === 'EMIT_PLAYER_ERROR'))
  assert.ok(
    rTimeout.effects.some(
      (e) => e.type === 'START_TIMER' && e.key === 'resolveTimeoutSkip' && e.ms === PLAYBACK_TIMER_MS.resolveTimeoutSkip
    )
  )
  assert.equal(PLAYBACK_TIMER_MS.resolveTimeoutSkip, 1000)

  const rError = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr1',
    message: 'Get url failed',
    autoSkipOnError: true,
  })
  assert.equal(rError.state.phase, 'error_cooldown')
  assert.ok(rError.effects.some((e) => e.type === 'SET_STATUS_RAW' && e.text === 'Get url failed'))
  assert.ok(rError.effects.some((e) => e.type === 'EMIT_PLAYER_ERROR'))
  assert.ok(
    rError.effects.some(
      (e) => e.type === 'START_TIMER' && e.key === 'resolveErrorSkip' && e.ms === PLAYBACK_TIMER_MS.resolveErrorSkip
    )
  )
  assert.equal(PLAYBACK_TIMER_MS.resolveErrorSkip, 5000)
})

test('USER_STOP and USER_PAUSE cancel all timers; late AUDIO_PLAYING when !intentPlaying emits ENGINE_PAUSE', () => {
  const sPlaying = {
    ...createInitialPlaybackFsmState(),
    phase: 'playing',
    trackId: 't1',
    traceId: 'tr1',
    intentPlaying: true,
    enginePlaying: true,
  }

  const rPause = transitionPlaybackFsm(sPlaying, { type: 'USER_PAUSE' })
  assert.equal(rPause.state.phase, 'paused')
  assert.equal(rPause.state.intentPlaying, false)
  assert.equal(rPause.state.enginePlaying, false)
  assert.ok(rPause.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(rPause.effects.some((e) => e.type === 'ENGINE_PAUSE'))

  const rLatePlayAfterPause = transitionPlaybackFsm(rPause.state, { type: 'AUDIO_PLAYING' })
  assert.equal(rLatePlayAfterPause.state.phase, 'paused')
  assert.equal(rLatePlayAfterPause.state.intentPlaying, false)
  assert.equal(rLatePlayAfterPause.state.enginePlaying, false)
  assert.ok(rLatePlayAfterPause.effects.some((e) => e.type === 'ENGINE_PAUSE'))

  const rStop = transitionPlaybackFsm(sPlaying, { type: 'USER_STOP' })
  assert.equal(rStop.state.phase, 'stopped')
  assert.equal(rStop.state.intentPlaying, false)
  assert.equal(rStop.state.enginePlaying, false)
  assert.ok(rStop.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(rStop.effects.some((e) => e.type === 'RESET_TRACE'))
  assert.ok(rStop.effects.some((e) => e.type === 'CLEAR_PREWARM'))
  assert.ok(rStop.effects.some((e) => e.type === 'ENGINE_STOP'))
  assert.ok(rStop.effects.some((e) => e.type === 'EMIT_PLAYER_STOP'))

  const rLatePlayAfterStop = transitionPlaybackFsm(rStop.state, { type: 'AUDIO_PLAYING' })
  assert.equal(rLatePlayAfterStop.state.phase, 'stopped')
  assert.ok(rLatePlayAfterStop.effects.some((e) => e.type === 'ENGINE_PAUSE'))
})

test('AUDIO_LOADSTART arms 25s mediaLoad; first timeout refreshes URL, second on same track skips next', () => {
  const sLoading = {
    ...createInitialPlaybackFsmState(),
    phase: 'loading',
    trackId: 't1',
    traceId: 'tr1',
    intentPlaying: true,
  }
  const rStart = transitionPlaybackFsm(sLoading, { type: 'AUDIO_LOADSTART', autoSkipOnError: true })
  assert.equal(rStart.state.phase, 'loading')
  assert.ok(
    rStart.effects.some((e) => e.type === 'START_TIMER' && e.key === 'mediaLoad' && e.ms === PLAYBACK_TIMER_MS.mediaLoad)
  )
  assert.equal(PLAYBACK_TIMER_MS.mediaLoad, 25000)

  const rTimeout1 = transitionPlaybackFsm(rStart.state, { type: 'TIMER_FIRED', key: 'mediaLoad' })
  assert.equal(rTimeout1.state.mediaLoadTimedOutTrackId, 't1')
  assert.equal(rTimeout1.state.isRefresh, true)
  assert.ok(
    rTimeout1.effects.some((e) => e.type === 'REQUEST_RESOLVE' && e.trackId === 't1' && e.isRefresh === true)
  )
  assert.ok(!rTimeout1.effects.some((e) => e.type === 'START_RESOLVE'))
  assert.ok(!rTimeout1.effects.some((e) => e.type === 'SKIP_NEXT'))

  // Round-trip: driver handles REQUEST_RESOLVE by minting a fresh traceId and dispatching RESOLVE_REQUEST
  const rRoundTrip = transitionPlaybackFsm(rTimeout1.state, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr-media-timeout-refresh',
    isRefresh: true,
    autoSkipOnError: true,
  })
  assert.equal(rRoundTrip.state.phase, 'resolving')
  assert.equal(rRoundTrip.state.mediaLoadTimedOutTrackId, 't1')
  assert.ok(
    rRoundTrip.effects.some(
      (e) =>
        e.type === 'START_RESOLVE' &&
        e.trackId === 't1' &&
        e.traceId === 'tr-media-timeout-refresh' &&
        e.isRefresh === true
    )
  )
  assert.ok(rRoundTrip.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad' && e.ms === 12000))

  const rTimeout2 = transitionPlaybackFsm(rRoundTrip.state, { type: 'TIMER_FIRED', key: 'mediaLoad' })
  assert.equal(rTimeout2.state.mediaLoadTimedOutTrackId, null)
  assert.equal(rTimeout2.state.phase, 'resolving')
  assert.ok(rTimeout2.effects.some((e) => e.type === 'SKIP_NEXT' && e.auto === true))
})

test('AUDIO_ERROR ignores code 1 and !intentPlaying, refreshes twice, then skips immediately when hidden or arms 1s timer when visible', () => {
  const sLoading = {
    ...createInitialPlaybackFsmState(),
    phase: 'loading',
    trackId: 't1',
    traceId: 'tr1',
    intentPlaying: true,
  }

  const rCode1 = transitionPlaybackFsm(sLoading, {
    type: 'AUDIO_ERROR',
    code: 1,
    autoSkipOnError: true,
    documentHidden: false,
  })
  assert.equal(rCode1.state, sLoading)
  assert.deepEqual(rCode1.effects, [])

  const sPaused = { ...sLoading, phase: 'paused', intentPlaying: false }
  const rPaused = transitionPlaybackFsm(sPaused, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: true,
    documentHidden: false,
  })
  assert.equal(rPaused.state, sPaused)
  assert.deepEqual(rPaused.effects, [])

  const rRef1 = transitionPlaybackFsm(sLoading, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: true,
    documentHidden: false,
  })
  assert.equal(rRef1.state.errorRefreshCount, 1)
  assert.equal(rRef1.state.phase, 'loading')
  assert.ok(rRef1.effects.some((e) => e.type === 'REQUEST_RESOLVE' && e.trackId === 't1' && e.isRefresh === true))
  assert.ok(!rRef1.effects.some((e) => e.type === 'START_RESOLVE'))
  assert.ok(rRef1.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__refresh_url'))

  // Round-trip: driver handles REQUEST_RESOLVE with a fresh traceId and RESOLVE_REQUEST succeeds
  const rRef1Req = transitionPlaybackFsm(rRef1.state, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr-err-1',
    isRefresh: true,
    autoSkipOnError: true,
  })
  assert.equal(rRef1Req.state.phase, 'resolving')
  assert.equal(rRef1Req.state.errorRefreshCount, 1)
  assert.ok(
    rRef1Req.effects.some(
      (e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr-err-1' && e.isRefresh === true
    )
  )
  assert.ok(rRef1Req.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad' && e.ms === 12000))

  // AUDIO_ERROR without traceId arriving while resolving must leave resolving so RESOLVE_REQUEST is not deduped
  const rRef2 = transitionPlaybackFsm(rRef1Req.state, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: true,
    documentHidden: false,
  })
  assert.equal(rRef2.state.errorRefreshCount, 2)
  assert.equal(rRef2.state.phase, 'loading')
  assert.equal(rRef2.state.traceId, null)
  assert.ok(rRef2.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveLoad'))
  assert.ok(rRef2.effects.some((e) => e.type === 'REQUEST_RESOLVE' && e.trackId === 't1' && e.isRefresh === true))
  assert.ok(!rRef2.effects.some((e) => e.type === 'START_RESOLVE'))

  const rRef2Req = transitionPlaybackFsm(rRef2.state, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr-err-2',
    isRefresh: true,
    autoSkipOnError: true,
  })
  assert.equal(rRef2Req.state.phase, 'resolving')
  assert.equal(rRef2Req.state.errorRefreshCount, 2)
  assert.ok(
    rRef2Req.effects.some(
      (e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr-err-2' && e.isRefresh === true
    )
  )

  const rVisible = transitionPlaybackFsm(rRef2Req.state, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: true,
    documentHidden: false,
  })
  assert.equal(rVisible.state.phase, 'error_cooldown')
  assert.ok(rVisible.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__error'))
  assert.ok(
    rVisible.effects.some(
      (e) => e.type === 'START_TIMER' && e.key === 'mediaErrorSkip' && e.ms === PLAYBACK_TIMER_MS.mediaErrorSkip
    )
  )
  assert.equal(PLAYBACK_TIMER_MS.mediaErrorSkip, 1000)

  const rHidden = transitionPlaybackFsm(rRef2.state, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: true,
    documentHidden: true,
  })
  assert.equal(rHidden.state.phase, 'error_cooldown')
  assert.ok(rHidden.effects.some((e) => e.type === 'SKIP_NEXT' && e.auto === true))
  assert.ok(!rHidden.effects.some((e) => e.type === 'START_TIMER' && e.key === 'mediaErrorSkip'))

  const rNoAutoSkip = transitionPlaybackFsm(rRef2.state, {
    type: 'AUDIO_ERROR',
    code: 3,
    autoSkipOnError: false,
    documentHidden: false,
  })
  assert.equal(rNoAutoSkip.state.intentPlaying, false)
  assert.ok(!rNoAutoSkip.effects.some((e) => e.type === 'SKIP_NEXT'))
  assert.ok(!rNoAutoSkip.effects.some((e) => e.type === 'START_TIMER' && e.key === 'mediaErrorSkip'))
  assert.ok(rNoAutoSkip.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))
  assert.ok(rNoAutoSkip.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__error'))
})

test('RESOLVE_FAILED without autoSkipOnError clears intentPlaying so UI play/pause stays in sync', () => {
  const sResolving = transitionPlaybackFsm(createInitialPlaybackFsmState(), {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: false,
  }).state

  const rFail = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr1',
    message: 'Get url failed',
    autoSkipOnError: false,
  })
  assert.equal(rFail.state.phase, 'error_cooldown')
  assert.equal(rFail.state.intentPlaying, false)
  assert.ok(rFail.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))

  const rTimeout = transitionPlaybackFsm(sResolving, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr1',
    message: 'Audio resolution timeout',
    autoSkipOnError: false,
  })
  assert.equal(rTimeout.state.phase, 'error_cooldown')
  assert.equal(rTimeout.state.intentPlaying, false)
  assert.ok(rTimeout.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))
})

test('consecutive auto-error skips cap out and cycle-guard stops wrapping back to failed tracks', () => {
  // 1. Cycle guard: 2-track listLoop wraps t1 -> t2 -> t1 and stops cleanly on t1
  let s = transitionPlaybackFsm(createInitialPlaybackFsmState(), {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  }).state
  let r = transitionPlaybackFsm(s, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr1',
    message: 'Get url failed',
    autoSkipOnError: true,
  })
  assert.equal(r.state.consecutiveErrorCount, 1)
  assert.deepEqual(r.state.errorVisitedTrackIds, ['t1'])
  r = transitionPlaybackFsm(r.state, { type: 'TIMER_FIRED', key: 'resolveErrorSkip' })
  assert.ok(r.effects.some((e) => e.type === 'SKIP_NEXT' && e.auto === true && e.reason === 'error'))

  // Auto-skip advances to t2 (preserves consecutiveErrorCount & visited set)
  s = transitionPlaybackFsm(r.state, {
    type: 'TRACK_CHANGED',
    trackId: 't2',
  }).state
  s = transitionPlaybackFsm(s, {
    type: 'PLAY_TRACK',
    trackId: 't2',
    traceId: 'tr2',
    autoSkipOnError: true,
    fromErrorSkip: true,
  }).state
  assert.equal(s.phase, 'resolving')
  assert.equal(s.consecutiveErrorCount, 1)

  r = transitionPlaybackFsm(s, {
    type: 'RESOLVE_FAILED',
    traceId: 'tr2',
    message: 'Get url failed',
    autoSkipOnError: true,
  })
  assert.equal(r.state.consecutiveErrorCount, 2)
  assert.deepEqual(r.state.errorVisitedTrackIds, ['t1', 't2'])

  // Wrapping back to already-failed t1 via fromErrorSkip MUST halt immediately
  const rWrap = transitionPlaybackFsm(r.state, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr3',
    autoSkipOnError: true,
    fromErrorSkip: true,
  })
  assert.equal(rWrap.state.phase, 'error_cooldown')
  assert.equal(rWrap.state.intentPlaying, false)
  assert.ok(rWrap.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))
  assert.ok(!rWrap.effects.some((e) => e.type === 'START_RESOLVE'))

  // 2. Max consecutive error cap (opts.maxConsecutiveErrors = 3) stops on 3rd distinct failing track
  let sCap = createInitialPlaybackFsmState()
  for (let i = 1; i <= 3; i++) {
    const id = `track-${i}`
    const traceId = `tr-cap-${i}`
    sCap = transitionPlaybackFsm(
      sCap,
      { type: 'PLAY_TRACK', trackId: id, traceId, autoSkipOnError: true, fromErrorSkip: i > 1 },
      { maxConsecutiveErrors: 3 }
    ).state
    const failed = transitionPlaybackFsm(
      sCap,
      { type: 'RESOLVE_FAILED', traceId, message: 'Get url failed', autoSkipOnError: true },
      { maxConsecutiveErrors: 3 }
    )
    sCap = failed.state
    if (i < 3) {
      assert.equal(sCap.intentPlaying, true)
      assert.ok(failed.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveErrorSkip'))
    } else {
      assert.equal(sCap.intentPlaying, false)
      assert.ok(failed.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))
      assert.ok(!failed.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveErrorSkip'))
    }
  }

  // 3. Successful AUDIO_PLAYING or manual PLAY_TRACK resets error streak
  const sManual = transitionPlaybackFsm(sCap, {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr-manual',
    autoSkipOnError: true,
    fromErrorSkip: false,
  }).state
  assert.equal(sManual.consecutiveErrorCount, 0)
  assert.deepEqual(sManual.errorVisitedTrackIds, [])

  const sMidStreak = {
    ...sManual,
    consecutiveErrorCount: 2,
    errorVisitedTrackIds: ['t0', 't1'],
  }
  const sPlaying = transitionPlaybackFsm(sMidStreak, { type: 'AUDIO_PLAYING' }).state
  assert.equal(sPlaying.consecutiveErrorCount, 0)
  assert.deepEqual(sPlaying.errorVisitedTrackIds, [])
})

test('AUDIO_WAITING, AUDIO_LOADEDDATA, AUDIO_EMPTIED, AUDIO_ENDED, TRACK_CHANGED, and TIMER_FIRED guardrails behave cleanly', () => {
  const sPlaying = {
    ...createInitialPlaybackFsmState(),
    phase: 'playing',
    trackId: 't1',
    traceId: 'tr1',
    intentPlaying: true,
    enginePlaying: true,
  }
  const rWait = transitionPlaybackFsm(sPlaying, { type: 'AUDIO_WAITING' })
  assert.equal(rWait.state.phase, 'buffering')
  assert.ok(rWait.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__buffering'))

  const rLoaded = transitionPlaybackFsm({ ...sPlaying, fromCache: false }, { type: 'AUDIO_LOADEDDATA' })
  assert.ok(rLoaded.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__buffering_play'))

  const rEmptied = transitionPlaybackFsm(sPlaying, { type: 'AUDIO_EMPTIED' })
  assert.equal(rEmptied.state.enginePlaying, false)
  assert.ok(rEmptied.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaLoad'))
  assert.ok(rEmptied.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaErrorSkip'))

  const rEnded = transitionPlaybackFsm(sPlaying, { type: 'AUDIO_ENDED' })
  assert.equal(rEnded.state.enginePlaying, false)
  assert.ok(rEnded.effects.some((e) => e.type === 'SET_STATUS_KEY' && e.key === 'player__end'))
  assert.ok(rEnded.effects.some((e) => e.type === 'SKIP_NEXT' && e.auto === true))

  const rTrackChanged = transitionPlaybackFsm(
    { ...sPlaying, errorRefreshCount: 2, mediaLoadTimedOutTrackId: 't1' },
    { type: 'TRACK_CHANGED', trackId: 't2' }
  )
  assert.equal(rTrackChanged.state.trackId, 't2')
  assert.equal(rTrackChanged.state.errorRefreshCount, 0)
  assert.equal(rTrackChanged.state.mediaLoadTimedOutTrackId, null)
  assert.ok(rTrackChanged.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaLoad'))
  assert.ok(rTrackChanged.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaErrorSkip'))

  const sCooldown = {
    ...createInitialPlaybackFsmState(),
    phase: 'error_cooldown',
    trackId: 't2',
    intentPlaying: true,
  }
  const rStaleSkip = transitionPlaybackFsm(sCooldown, { type: 'TIMER_FIRED', key: 'mediaErrorSkip', trackId: 't1' })
  assert.deepEqual(rStaleSkip.effects, [])
  const rValidSkip = transitionPlaybackFsm(sCooldown, { type: 'TIMER_FIRED', key: 'mediaErrorSkip', trackId: 't2' })
  assert.ok(rValidSkip.effects.some((e) => e.type === 'SKIP_NEXT' && e.auto === true))
})

test('USER_PLAY cancels error skip timers and emits ENGINE_PLAY or START_RESOLVE', () => {
  const sPaused = {
    ...createInitialPlaybackFsmState(),
    phase: 'paused',
    trackId: 't1',
    traceId: null,
    intentPlaying: false,
    enginePlaying: false,
  }
  const rResume = transitionPlaybackFsm(sPaused, { type: 'USER_PLAY', isEngineEmpty: false })
  assert.equal(rResume.state.intentPlaying, true)
  assert.ok(rResume.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveTimeoutSkip'))
  assert.ok(rResume.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveErrorSkip'))
  assert.ok(rResume.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaErrorSkip'))
  assert.ok(rResume.effects.some((e) => e.type === 'ENGINE_PLAY'))

  const rEmpty = transitionPlaybackFsm(sPaused, {
    type: 'USER_PLAY',
    isEngineEmpty: true,
    traceId: 'tr-resume',
    autoSkipOnError: true,
  })
  assert.equal(rEmpty.state.phase, 'resolving')
  assert.equal(rEmpty.state.traceId, 'tr-resume')
  assert.ok(rEmpty.effects.some((e) => e.type === 'START_RESOLVE' && e.trackId === 't1' && e.traceId === 'tr-resume'))
  assert.ok(rEmpty.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad' && e.ms === 12000))

  // USER_PLAY without traceId after USER_PAUSE/USER_STOP emits REQUEST_RESOLVE and round-trips through RESOLVE_REQUEST
  for (const initialPhase of ['paused', 'stopped']) {
    const s = {
      ...sPaused,
      phase: initialPhase,
      traceId: null,
      intentPlaying: false,
    }
    const rReq = transitionPlaybackFsm(s, { type: 'USER_PLAY', isEngineEmpty: true })
    assert.equal(rReq.state.intentPlaying, true)
    assert.equal(rReq.state.phase, initialPhase)
    assert.ok(rReq.effects.some((e) => e.type === 'REQUEST_RESOLVE' && e.trackId === 't1' && e.isRefresh === false))
    assert.ok(!rReq.effects.some((e) => e.type === 'START_RESOLVE'))

    const rStart = transitionPlaybackFsm(rReq.state, {
      type: 'RESOLVE_REQUEST',
      trackId: 't1',
      traceId: `tr-${initialPhase}-resume`,
      autoSkipOnError: true,
    })
    assert.equal(rStart.state.phase, 'resolving')
    assert.ok(
      rStart.effects.some(
        (e) =>
          e.type === 'START_RESOLVE' &&
          e.trackId === 't1' &&
          e.traceId === `tr-${initialPhase}-resume` &&
          e.isRefresh === false
      )
    )
    assert.ok(rStart.effects.some((e) => e.type === 'START_TIMER' && e.key === 'resolveLoad' && e.ms === 12000))
  }
})

test('AUDIO_PLAYING leaving resolving cancels resolveLoad timer', () => {
  const sResolving = transitionPlaybackFsm(createInitialPlaybackFsmState(), {
    type: 'PLAY_TRACK',
    trackId: 't1',
    traceId: 'tr1',
    autoSkipOnError: true,
  }).state
  const rPlaying = transitionPlaybackFsm(sResolving, { type: 'AUDIO_PLAYING' })
  assert.equal(rPlaying.state.phase, 'playing')
  assert.equal(rPlaying.state.enginePlaying, true)
  assert.ok(rPlaying.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'mediaLoad'))
  assert.ok(rPlaying.effects.some((e) => e.type === 'CANCEL_TIMER' && e.key === 'resolveLoad'))
})

test('QUEUE_ENDED clears intentPlaying and cancels timers without overwriting status text', () => {
  const sAfterEnded = {
    ...createInitialPlaybackFsmState(),
    phase: 'idle',
    trackId: 't1',
    traceId: 'tr1',
    intentPlaying: true,
    enginePlaying: false,
  }
  const r = transitionPlaybackFsm(sAfterEnded, { type: 'QUEUE_ENDED' })
  assert.equal(r.state.phase, 'idle')
  assert.equal(r.state.traceId, null)
  assert.equal(r.state.intentPlaying, false)
  assert.equal(r.state.enginePlaying, false)
  assert.ok(r.effects.some((e) => e.type === 'CANCEL_ALL_TIMERS'))
  assert.ok(r.effects.some((e) => e.type === 'SET_INTENT_PLAYING' && e.value === false))
  assert.ok(!r.effects.some((e) => e.type === 'SET_STATUS_KEY' || e.type === 'SET_STATUS_RAW'))
  assert.ok(!r.effects.some((e) => e.type === 'ENGINE_PAUSE' || e.type === 'ENGINE_STOP' || e.type === 'EMIT_PLAYER_STOP'))

  // Subsequent RESOLVE_REQUEST is ignored because intentPlaying is false
  const rResolve = transitionPlaybackFsm(r.state, {
    type: 'RESOLVE_REQUEST',
    trackId: 't1',
    traceId: 'tr2',
    autoSkipOnError: true,
  })
  assert.equal(rResolve.state, r.state)
  assert.deepEqual(rResolve.effects, [])
})

test('createTimerRegistry replaces duplicate keys, cancels individual keys, and cancelAll clears everything', () => {
  let nextId = 1
  const scheduled = new Map()
  const cleared = []
  const registry = createTimerRegistry({
    setTimeout(cb, ms) {
      const id = nextId++
      scheduled.set(id, { cb, ms })
      return id
    },
    clearTimeout(id) {
      cleared.push(id)
      scheduled.delete(id)
    },
  })

  let fired = []
  registry.schedule('resolveLoad', 12000, () => fired.push('first'))
  assert.equal(registry.has('resolveLoad'), true)
  registry.schedule('resolveLoad', 12000, () => fired.push('second'))
  assert.deepEqual(cleared, [1])
  assert.equal(scheduled.size, 1)

  registry.schedule('mediaLoad', 25000, () => fired.push('media'))
  registry.schedule('mediaErrorSkip', 1000, () => fired.push('skip'))
  assert.equal(registry.has('mediaLoad'), true)
  assert.equal(registry.has('mediaErrorSkip'), true)

  registry.cancel('mediaLoad')
  assert.equal(registry.has('mediaLoad'), false)
  assert.deepEqual(cleared, [1, 3])

  // Fire second resolveLoad callback and ensure registry drops it cleanly
  const entry = scheduled.get(2)
  scheduled.delete(2)
  entry.cb()
  assert.deepEqual(fired, ['second'])
  assert.equal(registry.has('resolveLoad'), false)

  registry.cancelAll()
  assert.equal(registry.has('mediaErrorSkip'), false)
  assert.equal(scheduled.size, 0)
  assert.deepEqual(cleared, [1, 3, 4])
})
