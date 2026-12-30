/**
 * Cross-platform unified LUFS loudness normalization engine (-14 LUFS target)
 * with ITU-R BS.1770-4 K-weighted frame estimation, ReplayGain tag fallback,
 * smooth gain riding ([-12 dB, +9 dB]), and brickwall anti-clipping limiter config.
 *
 * Pure TypeScript core with zero DOM/WebAudio dependency; WebAudio wiring is
 * provided via a thin adapter (`attachWebAudioLoudnessNormalizer`).
 */

export const DEFAULT_TARGET_LUFS = -14
export const MIN_GAIN_DB = -12
export const MAX_GAIN_DB = 9
export const DEFAULT_HEADROOM_DB = -1
export const DEFAULT_REPLAYGAIN_REFERENCE_LUFS = -18
export const ABSOLUTE_SILENCE_GATE_LUFS = -70
export const NOISE_FLOOR_FREEZE_LUFS = -55

/** Brickwall anti-clipping DynamicsCompressorNode configuration (-1 dBFS ceiling). */
export const DEFAULT_LIMITER_CONFIG = Object.freeze({
  threshold: -1,
  knee: 0,
  ratio: 20,
  attack: 0.002,
  release: 0.1,
})

export interface ReplayGainMetadata {
  /** ReplayGain track gain in dB (typically referenced to -18 LUFS). */
  trackGainDb?: number | null
  /** Linear sample/true peak (e.g. 0.98 or 1.05). Used for anti-clipping headroom. */
  trackPeak?: number | null
  /** Direct integrated loudness measurement in LUFS if known. */
  integratedLufs?: number | null
  /** Reference loudness for `trackGainDb` (defaults to -18 LUFS per ReplayGain 2.0 / EBU R128). */
  referenceLufs?: number | null
}

export interface LoudnessNormalizerOptions {
  enabled?: boolean
  targetLufs?: number
  minGainDb?: number
  maxGainDb?: number
  headroomDb?: number
  /** Time constant (seconds) when reducing gain (faster to tame loud tracks). */
  attackTimeSec?: number
  /** Time constant (seconds) when boosting gain (slower to avoid pumping). */
  releaseTimeSec?: number
}

export interface LoudnessSnapshot {
  enabled: boolean
  targetLufs: number
  momentaryLufs: number
  integratedLufs: number
  targetGainDb: number
  gainDb: number
  linearGain: number
  wasPeakLimited: boolean
}

export interface BiquadCoefficients {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

/** Convert decibels to linear amplitude gain. */
export function dbToLinear(db: number): number {
  if (!Number.isFinite(db)) return db === -Infinity ? 0 : 1
  return Math.pow(10, db / 20)
}

/** Convert linear amplitude to decibels (returns -Infinity for silence). */
export function linearToDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 1e-12) return -Infinity
  return 20 * Math.log10(linear)
}

/** Clamp gain in dB to the safe normalization range (default [-12 dB, +9 dB]). */
export function clampGainDb(gainDb: number, minDb = MIN_GAIN_DB, maxDb = MAX_GAIN_DB): number {
  if (!Number.isFinite(gainDb)) return 0
  return Math.max(minDb, Math.min(maxDb, gainDb))
}

/**
 * Compute ITU-R BS.1770-4 Stage 1 (pre-filter high-shelf) and Stage 2 (RLB high-pass)
 * biquad coefficients for an arbitrary sample rate via bilinear transform.
 */
export function computeKWeightingCoefficients(sampleRate: number): {
  shelf: BiquadCoefficients
  highPass: BiquadCoefficients
} {
  const fs = Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000

  // Stage 1: Acoustic head-effect high-shelf (+3.999843853973347 dB, f0 = 1681.974450955533 Hz, Q = 0.7071752369554196)
  const db = 3.999843853973347
  const f0Shelf = 1681.974450955533
  const qShelf = 0.7071752369554196
  const kShelf = Math.tan((Math.PI * f0Shelf) / fs)
  const vh = Math.pow(10, db / 20)
  const vb = Math.pow(vh, 0.4996667741545416)
  const a0Shelf = 1 + kShelf / qShelf + kShelf * kShelf
  const shelf: BiquadCoefficients = {
    b0: (vh + (vb * kShelf) / qShelf + kShelf * kShelf) / a0Shelf,
    b1: (2 * (kShelf * kShelf - vh)) / a0Shelf,
    b2: (vh - (vb * kShelf) / qShelf + kShelf * kShelf) / a0Shelf,
    a1: (2 * (kShelf * kShelf - 1)) / a0Shelf,
    a2: (1 - kShelf / qShelf + kShelf * kShelf) / a0Shelf,
  }

  // Stage 2: Revised Low-frequency B-weighting (RLB) high-pass (f0 = 38.13547087602444 Hz, Q = 0.5003270373238773)
  const f0Hp = 38.13547087602444
  const qHp = 0.5003270373238773
  const kHp = Math.tan((Math.PI * f0Hp) / fs)
  const a0Hp = 1 + kHp / qHp + kHp * kHp
  const highPass: BiquadCoefficients = {
    b0: 1 / a0Hp,
    b1: -2 / a0Hp,
    b2: 1 / a0Hp,
    a1: (2 * (kHp * kHp - 1)) / a0Hp,
    a2: (1 - kHp / qHp + kHp * kHp) / a0Hp,
  }

  return { shelf, highPass }
}

interface BiquadState {
  x1: number
  x2: number
  y1: number
  y2: number
}

function createBiquadState(): BiquadState {
  return { x1: 0, x2: 0, y1: 0, y2: 0 }
}

function applyBiquadSample(x: number, c: BiquadCoefficients, s: BiquadState): number {
  const y = c.b0 * x + c.b1 * s.x1 + c.b2 * s.x2 - c.a1 * s.y1 - c.a2 * s.y2
  s.x2 = s.x1
  s.x1 = x
  s.y2 = s.y1
  s.y1 = Number.isFinite(y) ? y : 0
  return s.y1
}

/**
 * Estimate K-weighted loudness (LUFS) of a single time-domain PCM frame.
 * Returns -Infinity for silence below the ITU-R BS.1770 absolute gate (-70 LUFS).
 */
export function estimateFrameLufs(samples: Float32Array, sampleRate = 48000): number {
  if (!samples.length) return -Infinity
  const { shelf, highPass } = computeKWeightingCoefficients(sampleRate)
  const s1 = createBiquadState()
  const s2 = createBiquadState()
  let sumSq = 0
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i]
    if (!Number.isFinite(raw)) continue
    const y1 = applyBiquadSample(raw, shelf, s1)
    const y2 = applyBiquadSample(y1, highPass, s2)
    sumSq += y2 * y2
  }
  const meanSquare = sumSq / samples.length
  if (meanSquare <= 1e-12) return -Infinity
  const lufs = -0.691 + 10 * Math.log10(meanSquare)
  return lufs < ABSOLUTE_SILENCE_GATE_LUFS ? -Infinity : lufs
}

/**
 * Compute desired gain in dB from measured loudness and/or ReplayGain tags,
 * enforcing anti-clipping peak headroom and [-12 dB, +9 dB] safety bounds.
 */
export function computeTargetGainDb(params: {
  measuredLufs?: number | null
  replayGain?: ReplayGainMetadata | null
  targetLufs?: number
  minGainDb?: number
  maxGainDb?: number
  headroomDb?: number
}): { gainDb: number; linearGain: number; wasPeakLimited: boolean } {
  const targetLufs = Number.isFinite(params.targetLufs) ? (params.targetLufs as number) : DEFAULT_TARGET_LUFS
  const minDb = Number.isFinite(params.minGainDb) ? (params.minGainDb as number) : MIN_GAIN_DB
  const maxDb = Number.isFinite(params.maxGainDb) ? (params.maxGainDb as number) : MAX_GAIN_DB
  const headroomDb = Number.isFinite(params.headroomDb) ? (params.headroomDb as number) : DEFAULT_HEADROOM_DB
  const rg = params.replayGain

  let rawGainDb = 0
  if (rg && typeof rg.integratedLufs === 'number' && Number.isFinite(rg.integratedLufs)) {
    rawGainDb = targetLufs - rg.integratedLufs
  } else if (rg && typeof rg.trackGainDb === 'number' && Number.isFinite(rg.trackGainDb)) {
    const refLufs =
      typeof rg.referenceLufs === 'number' && Number.isFinite(rg.referenceLufs)
        ? rg.referenceLufs
        : DEFAULT_REPLAYGAIN_REFERENCE_LUFS
    rawGainDb = rg.trackGainDb + (targetLufs - refLufs)
  } else if (
    typeof params.measuredLufs === 'number' &&
    Number.isFinite(params.measuredLufs) &&
    params.measuredLufs > ABSOLUTE_SILENCE_GATE_LUFS
  ) {
    rawGainDb = targetLufs - params.measuredLufs
  }

  let wasPeakLimited = false
  if (rg && typeof rg.trackPeak === 'number' && Number.isFinite(rg.trackPeak) && rg.trackPeak > 0) {
    const peakDb = linearToDb(rg.trackPeak)
    const maxSafeGainDb = headroomDb - peakDb
    if (rawGainDb > maxSafeGainDb) {
      rawGainDb = maxSafeGainDb
      wasPeakLimited = true
    }
  }

  const gainDb = clampGainDb(rawGainDb, minDb, maxDb)
  return {
    gainDb,
    linearGain: dbToLinear(gainDb),
    wasPeakLimited,
  }
}

/**
 * Exponential gain smoother with asymmetric attack/release constants so loud passages
 * are tamed quickly while quiet passages rise smoothly without audible pumping.
 */
export function smoothGainDb(
  currentDb: number,
  targetDb: number,
  dtSec: number,
  attackTimeSec = 0.8,
  releaseTimeSec = 2.5
): number {
  if (!Number.isFinite(currentDb)) return clampGainDb(targetDb)
  if (!Number.isFinite(targetDb)) return currentDb
  const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)
  if (dt === 0) return currentDb
  const tau = targetDb < currentDb ? Math.max(0.05, attackTimeSec) : Math.max(0.1, releaseTimeSec)
  const alpha = 1 - Math.exp(-dt / tau)
  return currentDb + (targetDb - currentDb) * alpha
}

const MAX_ENERGY_BLOCKS = 300 // ~30s rolling gated integration at 100ms ticks

/**
 * Stateful K-weighted momentary & gated-integrated LUFS normalizer controller.
 * Runs synchronously on time-domain frames from AnalyserNode (zero ScriptProcessor).
 */
export class LoudnessNormalizerController {
  private enabled: boolean
  private targetLufs: number
  private readonly minGainDb: number
  private readonly maxGainDb: number
  private readonly headroomDb: number
  private readonly attackTimeSec: number
  private readonly releaseTimeSec: number

  private currentGainDb = 0
  private targetGainDb = 0
  private momentaryLufs = -Infinity
  private integratedLufs = -Infinity
  private wasPeakLimited = false
  private replayGain: ReplayGainMetadata | null = null

  private cachedSampleRate = 0
  private coeffs: { shelf: BiquadCoefficients; highPass: BiquadCoefficients } | null = null
  private shelfState: BiquadState = createBiquadState()
  private hpState: BiquadState = createBiquadState()
  private momentaryEnergies: number[] = []
  private gatedBlockEnergies: number[] = []

  constructor(options: LoudnessNormalizerOptions = {}) {
    this.enabled = options.enabled ?? true
    this.targetLufs = options.targetLufs ?? DEFAULT_TARGET_LUFS
    this.minGainDb = options.minGainDb ?? MIN_GAIN_DB
    this.maxGainDb = options.maxGainDb ?? MAX_GAIN_DB
    this.headroomDb = options.headroomDb ?? DEFAULT_HEADROOM_DB
    this.attackTimeSec = options.attackTimeSec ?? 0.8
    this.releaseTimeSec = options.releaseTimeSec ?? 2.5
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(enabled: boolean): LoudnessSnapshot {
    this.enabled = enabled
    if (!enabled) {
      this.targetGainDb = 0
      this.currentGainDb = 0
      this.wasPeakLimited = false
    } else if (this.replayGain) {
      const computed = computeTargetGainDb({
        replayGain: this.replayGain,
        targetLufs: this.targetLufs,
        minGainDb: this.minGainDb,
        maxGainDb: this.maxGainDb,
        headroomDb: this.headroomDb,
      })
      this.targetGainDb = computed.gainDb
      this.currentGainDb = computed.gainDb
      this.wasPeakLimited = computed.wasPeakLimited
    }
    return this.getSnapshot()
  }

  setTargetLufs(targetLufs: number): LoudnessSnapshot {
    if (Number.isFinite(targetLufs)) {
      this.targetLufs = Math.max(-24, Math.min(-6, targetLufs))
    }
    return this.getSnapshot()
  }

  /** Reset track-local accumulators when switching tracks, optionally seeding ReplayGain metadata. */
  onTrackChanged(replayGain: ReplayGainMetadata | null = null): LoudnessSnapshot {
    this.replayGain = replayGain
    this.shelfState = createBiquadState()
    this.hpState = createBiquadState()
    this.momentaryEnergies = []
    this.gatedBlockEnergies = []
    this.momentaryLufs = -Infinity
    this.integratedLufs = -Infinity

    if (this.enabled && replayGain) {
      const computed = computeTargetGainDb({
        replayGain,
        targetLufs: this.targetLufs,
        minGainDb: this.minGainDb,
        maxGainDb: this.maxGainDb,
        headroomDb: this.headroomDb,
      })
      this.targetGainDb = computed.gainDb
      this.currentGainDb = computed.gainDb
      this.wasPeakLimited = computed.wasPeakLimited
    } else {
      this.targetGainDb = 0
      this.currentGainDb = 0
      this.wasPeakLimited = false
    }
    return this.getSnapshot()
  }

  getSnapshot(): LoudnessSnapshot {
    const gainDb = this.enabled ? this.currentGainDb : 0
    return {
      enabled: this.enabled,
      targetLufs: this.targetLufs,
      momentaryLufs: this.momentaryLufs,
      integratedLufs: this.integratedLufs,
      targetGainDb: this.enabled ? this.targetGainDb : 0,
      gainDb,
      linearGain: dbToLinear(gainDb),
      wasPeakLimited: this.enabled && this.wasPeakLimited,
    }
  }

  /**
   * Analyze a time-domain frame (e.g. from `AnalyserNode.getFloatTimeDomainData`)
   * and advance the smooth gain rider by `dtSec`.
   */
  processTimeDomainFrame(samples: Float32Array, sampleRate = 48000, dtSec = 0.1): LoudnessSnapshot {
    if (!this.enabled) {
      this.targetGainDb = 0
      this.currentGainDb = 0
      return this.getSnapshot()
    }

    // If static ReplayGain / integrated LUFS metadata is present, stay locked to it without pumping.
    if (
      this.replayGain &&
      ((typeof this.replayGain.integratedLufs === 'number' && Number.isFinite(this.replayGain.integratedLufs)) ||
        (typeof this.replayGain.trackGainDb === 'number' && Number.isFinite(this.replayGain.trackGainDb)))
    ) {
      const computed = computeTargetGainDb({
        replayGain: this.replayGain,
        targetLufs: this.targetLufs,
        minGainDb: this.minGainDb,
        maxGainDb: this.maxGainDb,
        headroomDb: this.headroomDb,
      })
      this.targetGainDb = computed.gainDb
      this.wasPeakLimited = computed.wasPeakLimited
      this.currentGainDb = smoothGainDb(
        this.currentGainDb,
        this.targetGainDb,
        dtSec,
        this.attackTimeSec,
        this.releaseTimeSec
      )
      return this.getSnapshot()
    }

    if (!samples.length) return this.getSnapshot()

    if (sampleRate !== this.cachedSampleRate || !this.coeffs) {
      this.cachedSampleRate = sampleRate
      this.coeffs = computeKWeightingCoefficients(sampleRate)
      this.shelfState = createBiquadState()
      this.hpState = createBiquadState()
    }

    const { shelf, highPass } = this.coeffs
    let sumSq = 0
    let framePeak = 0
    for (let i = 0; i < samples.length; i++) {
      const raw = samples[i]
      if (!Number.isFinite(raw)) continue
      const abs = Math.abs(raw)
      if (abs > framePeak) framePeak = abs
      const y1 = applyBiquadSample(raw, shelf, this.shelfState)
      const y2 = applyBiquadSample(y1, highPass, this.hpState)
      sumSq += y2 * y2
    }

    const blockMeanSq = sumSq / samples.length
    const blockLufs = blockMeanSq > 1e-12 ? -0.691 + 10 * Math.log10(blockMeanSq) : -Infinity

    // 400ms momentary window (~4 blocks at 100ms ticks)
    this.momentaryEnergies.push(blockMeanSq)
    if (this.momentaryEnergies.length > 4) this.momentaryEnergies.shift()
    const momentaryMeanSq =
      this.momentaryEnergies.reduce((acc, v) => acc + v, 0) / this.momentaryEnergies.length
    this.momentaryLufs = momentaryMeanSq > 1e-12 ? -0.691 + 10 * Math.log10(momentaryMeanSq) : -Infinity

    // ITU-R BS.1770 absolute gate (-70 LUFS) + relative gate (-10 LU)
    const absGateEnergy = Math.pow(10, (ABSOLUTE_SILENCE_GATE_LUFS + 0.691) / 10)
    if (momentaryMeanSq >= absGateEnergy) {
      this.gatedBlockEnergies.push(momentaryMeanSq)
      if (this.gatedBlockEnergies.length > MAX_ENERGY_BLOCKS) this.gatedBlockEnergies.shift()
    }

    if (this.gatedBlockEnergies.length > 0) {
      const ungatedMean =
        this.gatedBlockEnergies.reduce((acc, v) => acc + v, 0) / this.gatedBlockEnergies.length
      const relThreshold = ungatedMean * Math.pow(10, -10 / 10) // -10 LU
      let gatedSum = 0
      let gatedCount = 0
      for (const e of this.gatedBlockEnergies) {
        if (e >= relThreshold) {
          gatedSum += e
          gatedCount++
        }
      }
      const integratedMean = gatedCount > 0 ? gatedSum / gatedCount : ungatedMean
      this.integratedLufs = integratedMean > 1e-12 ? -0.691 + 10 * Math.log10(integratedMean) : -Infinity
    }

    // Silence freeze: do not boost background noise or nudge gain during silent frames/intros/outros.
    if (framePeak < 1e-4 || blockLufs < NOISE_FLOOR_FREEZE_LUFS || this.momentaryLufs < NOISE_FLOOR_FREEZE_LUFS) {
      return this.getSnapshot()
    }

    const effectiveLufs = Number.isFinite(this.integratedLufs) ? this.integratedLufs : this.momentaryLufs
    const computed = computeTargetGainDb({
      measuredLufs: effectiveLufs,
      replayGain: framePeak > 0 ? { trackPeak: framePeak } : null,
      targetLufs: this.targetLufs,
      minGainDb: this.minGainDb,
      maxGainDb: this.maxGainDb,
      headroomDb: this.headroomDb,
    })

    this.targetGainDb = computed.gainDb
    this.wasPeakLimited = computed.wasPeakLimited
    this.currentGainDb = smoothGainDb(
      this.currentGainDb,
      this.targetGainDb,
      dtSec,
      this.attackTimeSec,
      this.releaseTimeSec
    )

    return this.getSnapshot()
  }
}

export interface WebAudioLoudnessStage {
  /** Input node to connect upstream audio into (AnalyserNode measuring pre-gain level). */
  input: AnalyserNode
  /** Output node to connect downstream (brickwall anti-clipping DynamicsCompressorNode). */
  output: DynamicsCompressorNode
  /** GainNode applying smooth LUFS normalization gain. */
  gainNode: GainNode
  /** Brickwall limiter DynamicsCompressorNode (-1 dBFS threshold, ratio 20). */
  limiterNode: DynamicsCompressorNode
  /** Pure DSP controller for inspection and state updates. */
  controller: LoudnessNormalizerController
  setEnabled: (enabled: boolean) => void
  setTargetLufs: (targetLufs: number) => void
  onTrackChanged: (replayGain?: ReplayGainMetadata | null) => void
  setMeteringActive: (active: boolean) => void
  getSnapshot: () => LoudnessSnapshot
  dispose: () => void
}

/**
 * Create a ScriptProcessor-free WebAudio loudness normalization + brickwall limiter stage:
 * `input (AnalyserNode) -> loudnessGain (GainNode) -> limiter (DynamicsCompressorNode)`
 */
export function createWebAudioLoudnessStage(
  audioContext: AudioContext,
  options: LoudnessNormalizerOptions = {}
): WebAudioLoudnessStage {
  const controller = new LoudnessNormalizerController(options)
  const meterAnalyser = audioContext.createAnalyser()
  meterAnalyser.fftSize = 2048
  meterAnalyser.smoothingTimeConstant = 0

  const loudnessGain = audioContext.createGain()
  loudnessGain.gain.value = 1

  const limiter = audioContext.createDynamicsCompressor()
  limiter.threshold.value = DEFAULT_LIMITER_CONFIG.threshold
  limiter.knee.value = DEFAULT_LIMITER_CONFIG.knee
  limiter.ratio.value = DEFAULT_LIMITER_CONFIG.ratio
  limiter.attack.value = DEFAULT_LIMITER_CONFIG.attack
  limiter.release.value = DEFAULT_LIMITER_CONFIG.release

  meterAnalyser.connect(loudnessGain)
  loudnessGain.connect(limiter)

  const frameBuffer = new Float32Array(meterAnalyser.fftSize)
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let lastTickAt = 0
  let meteringActive = false
  let disposed = false

  const applyGainSmooth = (linearGain: number, timeConstant = 0.08) => {
    if (disposed) return
    const now = audioContext.currentTime
    const safeGain = Number.isFinite(linearGain) ? Math.max(0.05, Math.min(4, linearGain)) : 1
    try {
      loudnessGain.gain.setTargetAtTime(safeGain, now, timeConstant)
    } catch {
      loudnessGain.gain.value = safeGain
    }
  }

  const stopTimer = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  const syncTimer = () => {
    if (disposed || !meteringActive || !controller.isEnabled()) {
      stopTimer()
      return
    }
    if (pollTimer !== null) return
    lastTickAt = performance.now()
    pollTimer = setInterval(() => {
      if (disposed || !meteringActive || !controller.isEnabled()) {
        stopTimer()
        return
      }
      if (audioContext.state !== 'running') return
      const now = performance.now()
      const dtSec = Math.max(0.02, Math.min(0.5, (now - lastTickAt) / 1000))
      lastTickAt = now
      meterAnalyser.getFloatTimeDomainData(frameBuffer)
      const snap = controller.processTimeDomainFrame(frameBuffer, audioContext.sampleRate, dtSec)
      applyGainSmooth(snap.linearGain, 0.08)
    }, 100)
  }

  return {
    input: meterAnalyser,
    output: limiter,
    gainNode: loudnessGain,
    limiterNode: limiter,
    controller,
    setEnabled(enabled: boolean) {
      const snap = controller.setEnabled(enabled)
      applyGainSmooth(snap.linearGain, 0.05)
      syncTimer()
    },
    setTargetLufs(targetLufs: number) {
      controller.setTargetLufs(targetLufs)
    },
    onTrackChanged(replayGain = null) {
      const snap = controller.onTrackChanged(replayGain)
      applyGainSmooth(snap.linearGain, 0.04)
    },
    setMeteringActive(active: boolean) {
      meteringActive = active
      syncTimer()
    },
    getSnapshot: () => controller.getSnapshot(),
    dispose() {
      disposed = true
      stopTimer()
      try {
        meterAnalyser.disconnect()
      } catch {}
      try {
        loudnessGain.disconnect()
      } catch {}
      try {
        limiter.disconnect()
      } catch {}
    },
  }
}
