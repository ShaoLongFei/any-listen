import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PREDICTIVE_PREFETCH_REMAINING_SEC,
  SHORT_TRACK_IMMEDIATE_PREFETCH_DURATION_SEC,
  createPrewarmGuard,
  shouldTriggerCrossfade,
  shouldTriggerPredictivePrefetch,
} from './predictivePrefetch.ts'

test('shouldTriggerPredictivePrefetch fires at <= 25s remaining and immediately for tracks < 35s', () => {
  assert.equal(PREDICTIVE_PREFETCH_REMAINING_SEC, 25)
  assert.equal(SHORT_TRACK_IMMEDIATE_PREFETCH_DURATION_SEC, 35)

  // Paused or invalid duration never triggers
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 180, duration: 200, isPlaying: false }), false)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 0, duration: 0, isPlaying: true }), false)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 0, duration: Number.NaN, isPlaying: true }), false)

  // Short tracks (< 35s) trigger immediately at t = 0
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 0, duration: 34.9, isPlaying: true }), true)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 0.2, duration: 18, isPlaying: true }), true)

  // Standard tracks (>= 35s) wait until remaining <= 25s
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 100, duration: 200, isPlaying: true }), false)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 174.5, duration: 200, isPlaying: true }), false)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 175, duration: 200, isPlaying: true }), true)
  assert.equal(shouldTriggerPredictivePrefetch({ currentTime: 195, duration: 200, isPlaying: true }), true)
})

test('shouldTriggerCrossfade enforces headroom, singleLoop, readiness, and single-fire guards', () => {
  const base = {
    currentTime: 196,
    duration: 200,
    crossfadeSec: 4,
    isSingleLoop: false,
    isCrossfading: false,
    alreadyTriggered: false,
    hasPrewarmedReady: true,
  }
  assert.equal(shouldTriggerCrossfade(base), true)
  assert.equal(shouldTriggerCrossfade({ ...base, currentTime: 195.5 }), false)
  assert.equal(shouldTriggerCrossfade({ ...base, crossfadeSec: 0 }), false)
  assert.equal(shouldTriggerCrossfade({ ...base, isSingleLoop: true }), false)
  assert.equal(shouldTriggerCrossfade({ ...base, isCrossfading: true }), false)
  assert.equal(shouldTriggerCrossfade({ ...base, alreadyTriggered: true }), false)
  assert.equal(shouldTriggerCrossfade({ ...base, hasPrewarmedReady: false }), false)
  // Track too short for crossfade headroom (duration <= crossfadeSec + 4)
  assert.equal(shouldTriggerCrossfade({ ...base, currentTime: 5, duration: 8, crossfadeSec: 4 }), false)
  // At 2x playbackRate, a 4s wall-clock crossfade must start 8s of media time before track end
  assert.equal(shouldTriggerCrossfade({ ...base, currentTime: 192.5, playbackRate: 2 }), true)
  assert.equal(shouldTriggerCrossfade({ ...base, currentTime: 191.5, playbackRate: 2 }), false)
})

test('createPrewarmGuard rejects stale async completions after track/queue invalidation', () => {
  const guard = createPrewarmGuard()

  const tokenA = guard.begin('track-A')
  assert.notEqual(tokenA, null)
  if (tokenA === null) return
  // Duplicate begin for same in-flight track returns null
  assert.equal(guard.begin('track-A'), null)

  // Queue changes before track-A resolves -> invalidate
  guard.invalidate()
  const tokenB = guard.begin('track-B')
  assert.notEqual(tokenB, null)
  if (tokenB === null) return
  assert.ok(tokenB > tokenA)

  // Late completion from track-A MUST be rejected
  assert.equal(guard.commit(tokenA, 'track-A', 'http://stale-a'), false)
  assert.equal(guard.peek('track-A'), null)

  // Valid completion from track-B commits cleanly
  assert.equal(guard.commit(tokenB, 'track-B', 'http://fresh-b'), true)
  assert.equal(guard.peek('track-B'), 'http://fresh-b')

  // Invalidate keeping track-B preserves standby without clearing
  assert.equal(guard.invalidate('track-B'), false)
  assert.equal(guard.peek('track-B'), 'http://fresh-b')

  // Invalidate with a different next track clears standby and signals deck clear
  assert.equal(guard.invalidate('track-C'), true)
  assert.equal(guard.peek('track-B'), null)
})

test('createPrewarmGuard applies failure cooldown and retry cap to prevent timeupdate retry storms', () => {
  let clock = 1000
  const guard = createPrewarmGuard({ failCooldownMs: 15_000, maxFailAttempts: 2, now: () => clock })

  // Attempt 1 fails -> suppressed during cooldown
  const t1 = guard.begin('broken-track')
  assert.notEqual(t1, null)
  guard.fail(t1!, 'broken-track')
  assert.equal(guard.begin('broken-track'), null)

  // After cooldown expires -> attempt 2 allowed, fails -> hits maxFailAttempts cap permanently until reset
  clock += 15_000
  const t2 = guard.begin('broken-track')
  assert.notEqual(t2, null)
  guard.fail(t2!, 'broken-track')
  clock += 60_000
  assert.equal(guard.begin('broken-track'), null)

  // Full invalidation (track/setting change) clears failure memory
  guard.invalidate(null)
  assert.notEqual(guard.begin('broken-track'), null)
})
