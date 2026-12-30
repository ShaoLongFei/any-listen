import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_LIMITER_CONFIG,
  DEFAULT_TARGET_LUFS,
  LoudnessNormalizerController,
  MAX_GAIN_DB,
  MIN_GAIN_DB,
  clampGainDb,
  computeKWeightingCoefficients,
  computeTargetGainDb,
  dbToLinear,
  estimateFrameLufs,
  linearToDb,
  smoothGainDb,
} from './loudnessNormalizer.ts'

function generateSineFrame(freqHz: number, amplitude: number, sampleRate = 48000, length = 4096): Float32Array {
  const buf = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)
  }
  return buf
}

test('dB <-> linear conversions and clamping respect [-12 dB, +9 dB] limits', () => {
  assert.ok(Math.abs(dbToLinear(0) - 1) < 1e-9)
  assert.ok(Math.abs(dbToLinear(-6) - 0.5011872336) < 1e-5)
  assert.ok(Math.abs(dbToLinear(6) - 1.995262315) < 1e-5)
  assert.equal(dbToLinear(-Infinity), 0)

  assert.ok(Math.abs(linearToDb(1) - 0) < 1e-9)
  assert.equal(linearToDb(0), -Infinity)
  assert.equal(linearToDb(-1), -Infinity)

  assert.equal(clampGainDb(-20), MIN_GAIN_DB)
  assert.equal(clampGainDb(25), MAX_GAIN_DB)
  assert.equal(clampGainDb(-3.5), -3.5)
  assert.equal(clampGainDb(Number.NaN), 0)
})

test('DEFAULT_LIMITER_CONFIG matches brickwall anti-clipping specification', () => {
  assert.deepEqual(DEFAULT_LIMITER_CONFIG, {
    threshold: -1,
    knee: 0,
    ratio: 20,
    attack: 0.002,
    release: 0.1,
  })
  assert.equal(DEFAULT_TARGET_LUFS, -14)
})

test('K-weighting filter attenuates sub-bass and boosts presence around 4 kHz per ITU-R BS.1770', () => {
  const coeffs48 = computeKWeightingCoefficients(48000)
  const coeffs44 = computeKWeightingCoefficients(44100)
  assert.ok(Number.isFinite(coeffs48.shelf.b0) && Number.isFinite(coeffs44.highPass.a1))

  const amp = 0.25
  const lufs30Hz = estimateFrameLufs(generateSineFrame(30, amp, 48000, 8192), 48000)
  const lufs1kHz = estimateFrameLufs(generateSineFrame(1000, amp, 48000, 8192), 48000)
  const lufs4kHz = estimateFrameLufs(generateSineFrame(4000, amp, 48000, 8192), 48000)

  // RLB high-pass attenuates 30Hz relative to 1kHz; pre-filter high-shelf boosts 4kHz by ~+3.5..4 dB.
  assert.ok(lufs30Hz < lufs1kHz - 2, `Expected 30Hz (${lufs30Hz}) < 1kHz (${lufs1kHz})`)
  assert.ok(lufs4kHz > lufs1kHz + 2.5, `Expected 4kHz (${lufs4kHz}) > 1kHz (${lufs1kHz})`)

  // Pure silence returns -Infinity (below -70 LUFS absolute gate).
  assert.equal(estimateFrameLufs(new Float32Array(2048), 48000), -Infinity)
})

test('computeTargetGainDb normalizes to -14 LUFS with ReplayGain fallback and anti-clipping headroom', () => {
  // Loud track at -8 LUFS -> -6 dB attenuation
  const loud = computeTargetGainDb({ measuredLufs: -8 })
  assert.ok(Math.abs(loud.gainDb - -6) < 1e-6)
  assert.equal(loud.wasPeakLimited, false)

  // Quiet track at -26 LUFS -> clamped to +9 dB max boost (not +12 dB)
  const quiet = computeTargetGainDb({ measuredLufs: -26 })
  assert.equal(quiet.gainDb, MAX_GAIN_DB)

  // Extremely loud track at -1 LUFS -> clamped to -12 dB min gain
  const extreme = computeTargetGainDb({ measuredLufs: -1 })
  assert.equal(extreme.gainDb, MIN_GAIN_DB)

  // ReplayGain 2.0 tag (-18 LUFS reference): trackGainDb = -4 dB => track is -14 LUFS => 0 dB at -14 LUFS target
  const rgMatch = computeTargetGainDb({ replayGain: { trackGainDb: -4 } })
  assert.ok(Math.abs(rgMatch.gainDb - 0) < 1e-6)

  // ReplayGain boost limited by peak headroom (-1 dBFS): trackPeak = 0.891 (-1 dBFS) prevents any boost > 0 dB
  const rgLimited = computeTargetGainDb({
    replayGain: { trackGainDb: 4, trackPeak: dbToLinear(-1) },
  })
  assert.equal(rgLimited.wasPeakLimited, true)
  assert.ok(Math.abs(rgLimited.gainDb - 0) < 1e-4)
})

test('smoothGainDb attacks faster than it releases to prevent pumping', () => {
  const stepDown = smoothGainDb(0, -6, 0.2, 0.8, 2.5)
  const stepUp = smoothGainDb(0, 6, 0.2, 0.8, 2.5)
  assert.ok(Math.abs(stepDown) > Math.abs(stepUp), 'Gain reduction should react faster than gain boost')
  assert.ok(stepDown < 0 && stepDown > -6)
  assert.ok(stepUp > 0 && stepUp < 6)
})

test('LoudnessNormalizerController converges smoothly toward -14 LUFS, freezes on silence, and resets cleanly on track change', () => {
  const ctrl = new LoudnessNormalizerController({ enabled: true, targetLufs: -14 })

  // Feed a loud 1kHz sine wave (~ -3.7 LUFS at full scale)
  const loudFrame = generateSineFrame(1000, 0.85, 48000, 2048)
  let snap = ctrl.getSnapshot()
  for (let i = 0; i < 40; i++) {
    snap = ctrl.processTimeDomainFrame(loudFrame, 48000, 0.1)
  }
  assert.ok(snap.gainDb < -6, `Expected loud track to be attenuated significantly, got ${snap.gainDb} dB`)
  assert.ok(snap.gainDb >= MIN_GAIN_DB)
  assert.ok(snap.linearGain < 0.5)

  // Silence frames freeze current gain (no pumping noise floor up)
  const gainBeforeSilence = snap.gainDb
  const silence = new Float32Array(2048)
  for (let i = 0; i < 15; i++) {
    snap = ctrl.processTimeDomainFrame(silence, 48000, 0.1)
  }
  assert.equal(snap.gainDb, gainBeforeSilence)

  // Track change with ReplayGain seeds initial gain immediately
  const seeded = ctrl.onTrackChanged({ integratedLufs: -20, trackPeak: 0.4 })
  assert.ok(Math.abs(seeded.gainDb - 6) < 1e-6)

  // Disabling returns unity gain immediately
  const disabled = ctrl.setEnabled(false)
  assert.equal(disabled.gainDb, 0)
  assert.equal(disabled.linearGain, 1)
})
