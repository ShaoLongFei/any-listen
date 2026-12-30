import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'
import type { RoamDislikeRule } from './types'

const BRACKET_SUFFIX_RE =
  /[\s]*[\(\（\[\【](?:live|现场|伴奏|纯音乐|消音|完整版|正式版|remix|dj|cover|翻唱|女声版|男声版|吉他版|钢琴版|变速|降调|升调|电影.*|电视剧.*|插曲.*|主题曲.*|片尾曲.*|片头曲.*|feat\.?[^)\）\]\】]*)[\)\）\]\】]/gi

const NOISE_PATTERNS: Array<{ key: string; re: RegExp }> = [
  { key: '伴奏', re: /(?:^|[\s(\（\[\【\-_])(?:伴奏|纯伴奏|消音|karaoke|instrumental|off\s*vocal)/i },
  { key: 'dj', re: /(?:^|[\s(\（\[\【\-_])(?:dj版?|串烧|热播dj|车载dj|慢摇|电音dj)/i },
  { key: '变速', re: /(?:0\.\d+x|1\.\d+x|倍速|变速|加速版|降速版|sped\s*up|slowed)/i },
  { key: '铃声', re: /(?:铃声|彩铃|闹铃|高潮版|片段)/i },
  { key: '翻唱', re: /(?:翻唱|cover(?:\s*by)?|翻自|戏腔版)/i },
  { key: '教学', re: /(?:吉他谱|教学|简谱|口琴谱|钢琴教学)/i },
]

export const normalizeText = (input: string | null | undefined): string => {
  if (!input) return ''
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\s]+/g, '')
    .trim()
}

export const normalizeTitle = (name: string | null | undefined): string => {
  if (!name) return ''
  const stripped = name
    .normalize('NFKC')
    .replace(BRACKET_SUFFIX_RE, '')
    .replace(/\s*-\s*(?:live|伴奏|dj|remix|cover|翻唱).*$/i, '')
  const norm = normalizeText(stripped)
  return norm || normalizeText(name)
}

export const splitArtists = (singer: string | null | undefined): string[] => {
  if (!singer) return []
  return singer
    .split(/[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean)
}

export const primaryArtist = (singer: string | null | undefined): string => {
  const list = splitArtists(singer)
  return normalizeText(list[0] ?? singer ?? '')
}

export const trackFingerprint = (name: string | null | undefined, singer: string | null | undefined): string => {
  return `${normalizeTitle(name)}|${primaryArtist(singer)}`
}

export const isNoiseTrack = (name: string | null | undefined, seedNames: string[] = []): boolean => {
  if (!name) return true
  const lower = name.normalize('NFKC').toLowerCase()
  const seedLower = seedNames.map((s) => s.normalize('NFKC').toLowerCase())
  for (const { re } of NOISE_PATTERNS) {
    if (!re.test(lower)) continue
    // Exempt if any active seed itself intentionally matches this noise pattern (e.g., DJ or instrumental seed)
    if (seedLower.some((s) => re.test(s))) continue
    return true
  }
  return false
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

export const formatDurationMs = (ms: number | null | undefined): string | null => {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return null
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}
