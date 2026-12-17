/**
 * Equal-power crossfade gain curve (sin / cos) so perceived loudness stays smooth
 * across overlapping outgoing and incoming decks without a mid-transition dip.
 */
export const equalPowerGains = (progress: number, baseVolume = 1): { outgoing: number; incoming: number } => {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0))
  const v = Math.max(0, Math.min(1, Number.isFinite(baseVolume) ? baseVolume : 1))
  const angle = p * Math.PI * 0.5
  return {
    outgoing: Math.max(0, Math.min(1, v * Math.cos(angle))),
    incoming: Math.max(0, Math.min(1, v * Math.sin(angle))),
  }
}
