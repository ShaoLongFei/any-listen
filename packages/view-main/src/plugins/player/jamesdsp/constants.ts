export const EQ_FREQS_10 = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

export const JAMESDSP_EQ_FREQS_15 = [
  25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000,
] as const

export const JAMESDSP_CROSSFEED_MODES = [
  { value: -1, labelKey: 'player__sound_effect_off' },
  { value: 0, labelKey: 'player__sound_effect_crossfeed_bs2b_weak' },
  { value: 1, labelKey: 'player__sound_effect_crossfeed_bs2b_strong' },
  { value: 2, labelKey: 'player__sound_effect_crossfeed_out_head_med' },
  { value: 3, labelKey: 'player__sound_effect_crossfeed_out_head_strong' },
  { value: 4, labelKey: 'player__sound_effect_crossfeed_out_head_extreme' },
  { value: 5, labelKey: 'player__sound_effect_crossfeed_surround_hrtf' },
] as const

export const JAMESDSP_REVERB_PRESETS = [
  { value: -1, labelKey: 'player__sound_effect_off' },
  { value: 0, labelKey: 'player__sound_effect_reverb_default' },
  { value: 1, labelKey: 'player__sound_effect_reverb_small_hall' },
  { value: 4, labelKey: 'player__sound_effect_reverb_medium_hall' },
  { value: 7, labelKey: 'player__sound_effect_reverb_large_hall' },
  { value: 11, labelKey: 'player__sound_effect_reverb_jazz_club' },
  { value: 12, labelKey: 'player__sound_effect_reverb_cathedral' },
  { value: 14, labelKey: 'player__sound_effect_reverb_studio' },
  { value: 17, labelKey: 'player__sound_effect_reverb_arena' },
] as const

export interface JamesDspConfig {
  enabled: boolean
  eqEnabled: boolean
  eqGains15: number[]
  bassGainDb: number
  stereoLevel: number // 0..100
  crossfeedMode: number // -1 = off, 0..5
  reverbPreset: number // -1 = off, 0..18
  tubeDriveDb: number // 0..12
  postGainDb: number // -6..12
  convolverEnabled: boolean
}

export const DEFAULT_JAMESDSP_CONFIG: JamesDspConfig = {
  enabled: false,
  eqEnabled: false,
  eqGains15: Array.from({ length: 15 }, () => 0),
  bassGainDb: 0,
  stereoLevel: 0,
  crossfeedMode: -1,
  reverbPreset: -1,
  tubeDriveDb: 0,
  postGainDb: 0,
  convolverEnabled: false,
}

/**
 * Log-frequency linear interpolation from 10-band EQ (31..16k Hz)
 * to JamesDSP's 15-band MultimodalEqualizer (25..16k Hz).
 * Matches the mobile client's interpolation curve bit-for-bit.
 */
export function interpolate10To15Bands(bands10: readonly number[]): number[] {
  const safe = EQ_FREQS_10.map((_, idx) => {
    const v = bands10[idx] ?? 0
    return Number.isFinite(v) ? Math.max(-15, Math.min(15, v)) : 0
  })
  return JAMESDSP_EQ_FREQS_15.map((f) => {
    if (f <= EQ_FREQS_10[0]) return safe[0]
    const lastIdx = EQ_FREQS_10.length - 1
    if (f >= EQ_FREQS_10[lastIdx]) return safe[lastIdx]
    const logF = Math.log(f)
    for (let i = 0; i < lastIdx; i++) {
      const f0 = EQ_FREQS_10[i]
      const f1 = EQ_FREQS_10[i + 1]
      if (f >= f0 && f <= f1) {
        const t = (logF - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
        return safe[i] + (safe[i + 1] - safe[i]) * t
      }
    }
    return 0
  })
}

export function hasActiveJamesDspEffect(cfg: JamesDspConfig): boolean {
  if (!cfg.enabled) return false
  return (
    cfg.eqEnabled ||
    cfg.bassGainDb > 0.05 ||
    cfg.stereoLevel > 0.5 ||
    cfg.crossfeedMode >= 0 ||
    cfg.reverbPreset >= 0 ||
    cfg.tubeDriveDb > 0.05 ||
    Math.abs(cfg.postGainDb) > 0.05 ||
    cfg.convolverEnabled
  )
}
