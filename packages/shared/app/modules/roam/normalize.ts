import { CONTRACT_CONSTANTS } from '@koda/common/generatedConstants'
import {
  formatDurationMs,
  isNoiseTrack,
  normalizeText,
  normalizeTitle,
  primaryArtist,
  splitArtists,
  trackFingerprint,
} from '@koda/common/trackNormalizer'

import type { RoamDislikeRule } from './types'

export {
  formatDurationMs,
  isNoiseTrack,
  normalizeText,
  normalizeTitle,
  primaryArtist,
  splitArtists,
  trackFingerprint,
}

export const matchesDislikeRule = (
  name: string | null | undefined,
  singer: string | null | undefined,
  rules: RoamDislikeRule[]
): boolean => {
  if (!rules.length) return false
  const normName = normalizeTitle(name)
  const rawName = normalizeText(name)
  const artists = splitArtists(singer).map(normalizeText)
  const normSinger = normalizeText(singer)
  for (const rule of rules) {
    const rName = rule.name ? normalizeTitle(rule.name) : ''
    const rRawName = rule.name ? normalizeText(rule.name) : ''
    const rSinger = rule.singer ? normalizeText(rule.singer) : ''
    if (rName && rSinger) {
      const nameMatch = normName === rName || rawName === rRawName
      const singerMatch = normSinger === rSinger || artists.includes(rSinger)
      if (nameMatch && singerMatch) return true
    } else if (rName && !rSinger) {
      if (normName === rName || rawName === rRawName) return true
    } else if (!rName && rSinger) {
      if (normSinger === rSinger || artists.includes(rSinger)) return true
    }
  }
  return false
}

export const decayWeight = (
  ts: number,
  now: number,
  halfLifeDays: number = CONTRACT_CONSTANTS.roam.decayDefaultHalfLifeDays
): number => {
  if (!Number.isFinite(ts) || ts <= 0) return CONTRACT_CONSTANTS.roam.decayFallbackWeight
  const ageDays = Math.max(0, (now - ts) / (24 * 60 * 60 * 1000))
  return Math.exp((-Math.LN2 * ageDays) / halfLifeDays)
}
