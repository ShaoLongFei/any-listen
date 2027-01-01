export const DEFAULT_DURATION_TOLERANCE_SEC = 5

const PUNCT_RE = /[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\u2026\s]+/g
const ARTIST_SPLIT_RE = /[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+/i

const BRACKET_EDITORIAL_OR_VERSION_RE =
  /[\s]*[\(\[\【](?:[^)\]\】]*(?:live|现场|演唱会|音乐会|巡演|concert|tour|stage|session|acoustic|unplugged|stripped|不插电|原声版|木吉他|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track|remix|rmx|club\s*mix|extended\s*mix|mashup|混音|重混|电音|dj|串烧|慢摇|cover|翻唱|翻自|戏腔|demo|小样|试听|完整版|正式版|官方版|原版|女声版|男声版|童声版|吉他版|钢琴版|变速|倍速|加速|降速|慢速|升调|降调|sped\s*up|speed\s*up|slowed|nightcore|remaster(?:ed)?|explicit|official|audio|studio|电影|电视剧|影视|动漫|游戏|插曲|主题曲|片尾曲|片头曲|推广曲|宣传曲|原声带|ost|feat\.?|ft\.?)[^)\]\】]*)[\)\]\】]/gi

const DASH_SUFFIX_RE =
  /\s*[-—]\s*(?:(?:live|现场|演唱会|伴奏|纯音乐|instrumental|inst\.?|acoustic|unplugged|dj|remix|rmx|cover|翻唱|demo|小样|试听|钢琴版|吉他版|完整版|正式版|remaster(?:ed)?).*)$/i

export interface VersionTagPattern {
  readonly tag: string
  readonly re: RegExp
}

const VERSION_TAG_PATTERNS: readonly VersionTagPattern[] = [
  {
    tag: 'live',
    re: /(?<![a-z])(?:live|concert|tour|stage|session)(?![a-z])|现场版?|演唱会|音乐会|巡演|ライブ|라이브/i,
  },
  {
    tag: 'acoustic',
    re: /(?<![a-z])(?:acoustic|unplugged|stripped)(?![a-z])|不插电|原声弹唱|木吉他版?|(?<!电影|电视|电视剧|影视|动漫|游戏|动画)原声版|アコースティック|어쿠스틱/i,
  },
  {
    tag: 'dj',
    re: /(?<![a-z])dj(?![a-z])|车载dj|慢摇|串烧|电音dj/i,
  },
  {
    tag: 'remix',
    re: /(?<![a-z])(?:remix|rmx|club\s*mix|extended\s*mix|edm|mashup)(?![a-z])|混音版?|重混|电音版|リミックス|리믹스/i,
  },
  {
    tag: 'instrumental',
    re: /(?<![a-z])(?:instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track)(?![a-z])|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|オフボーカル|インスト|반주/i,
  },
  {
    tag: 'cover',
    re: /(?<![a-z])(?:cover|tribute)(?![a-z])|翻唱|翻自|戏腔版|カバー|커버/i,
  },
  {
    tag: 'demo',
    re: /(?<![a-z])demo(?![a-z])|小样|试听版?|デモ|데모/i,
  },
  {
    tag: 'speed',
    re: /(?<![a-z])(?:sped\s*up|speed\s*up|slowed(?:\s*\+?\s*reverb)?|nightcore)(?![a-z])|(?:0\.\d+x|1\.\d+x|倍速|变速|加速版?|降速版?|慢速版?|升调|降调)/i,
  },
  {
    tag: 'piano',
    re: /(?<![a-z])piano\s*(?:ver\.?|version)(?![a-z])|钢琴版|钢琴弹唱/i,
  },
  {
    tag: 'guitar',
    re: /(?<![a-z])guitar\s*(?:ver\.?|version)(?![a-z])|吉他版|吉他弹唱/i,
  },
  {
    tag: 'vocal_gender',
    re: /女声版|男声版|童声版/i,
  },
]

const NOISE_PATTERNS: ReadonlyArray<{ readonly key: string; readonly re: RegExp }> = [
  { key: '伴奏', re: /(?:^|[\s(\（\[\【\-_])(?:伴奏|纯伴奏|消音|karaoke|instrumental|off\s*vocal)/i },
  { key: 'dj', re: /(?:^|[\s(\（\[\【\-_])(?:dj版?|串烧|热播dj|车载dj|慢摇|电音dj)/i },
  { key: '变速', re: /(?:0\.\d+x|1\.\d+x|倍速|变速|加速版|降速版|sped\s*up|slowed)/i },
  { key: '铃声', re: /(?:铃声|彩铃|闹铃|高潮版|片段)/i },
  { key: '翻唱', re: /(?:翻唱|cover(?:\s*by)?|翻自|戏腔版)/i },
  { key: '教学', re: /(?:吉他谱|教学|简谱|口琴谱|钢琴教学)/i },
]

export const foldFullwidth = (input: string): string => {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0)
    } else if (code === 0x3000) {
      out += ' '
    } else {
      out += input[i]
    }
  }
  return out
}

export const normalizeText = (input: string | null | undefined): string => {
  if (!input) return ''
  return foldFullwidth(input.normalize('NFKC')).toLowerCase().replace(PUNCT_RE, '').trim()
}

export const extractVersionTags = (name: string | null | undefined): string[] => {
  if (!name) return []
  const folded = foldFullwidth(name.normalize('NFKC'))
  const tags: string[] = []
  for (const { tag, re } of VERSION_TAG_PATTERNS) {
    if (re.test(folded)) {
      tags.push(tag)
    }
  }
  return tags
}

export const normalizeTitle = (name: string | null | undefined): string => {
  if (!name) return ''
  const folded = foldFullwidth(name.normalize('NFKC'))
  const stripped = folded.replace(BRACKET_EDITORIAL_OR_VERSION_RE, '').replace(DASH_SUFFIX_RE, '')
  const norm = normalizeText(stripped)
  return norm || normalizeText(folded)
}

export const splitArtists = (singer: string | null | undefined): string[] => {
  if (!singer) return []
  return foldFullwidth(singer.normalize('NFKC'))
    .split(ARTIST_SPLIT_RE)
    .map((part) => part.trim())
    .filter(Boolean)
}

export const primaryArtist = (singer: string | null | undefined): string => {
  const parts = splitArtists(singer)
  return normalizeText(parts[0] ?? singer ?? '')
}

export const trackFingerprint = (name: string | null | undefined, singer: string | null | undefined): string => {
  return `${normalizeTitle(name)}|${primaryArtist(singer)}`
}

export const isNoiseTrack = (name: string | null | undefined, seedNames: readonly string[] = []): boolean => {
  if (!name) return true
  const lower = foldFullwidth(name.normalize('NFKC')).toLowerCase()
  const seedLower = seedNames.map((s) => foldFullwidth(s.normalize('NFKC')).toLowerCase())
  for (const { re } of NOISE_PATTERNS) {
    if (!re.test(lower)) continue
    if (seedLower.some((s) => re.test(s))) continue
    return true
  }
  return false
}

export const parseDurationSec = (interval: string | number | null | undefined): number | null => {
  if (interval == null) return null
  if (typeof interval === 'number') {
    if (!Number.isFinite(interval) || interval <= 0) return null
    return Math.round(interval)
  }
  const trimmed = interval.trim()
  if (!trimmed) return null
  const parts = trimmed.split(':')
  if (parts.length < 2 || parts.length > 3) return null
  let total = 0
  for (const part of parts) {
    if (!/^\d+$/.test(part.trim())) return null
    total = total * 60 + Number.parseInt(part.trim(), 10)
  }
  return total > 0 ? total : null
}

export const parseIntervalToMs = (interval: string | number | null | undefined): number | null => {
  const sec = parseDurationSec(interval)
  return sec == null ? null : sec * 1000
}

export const formatDurationMs = (ms: number | null | undefined): string | null => {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return null
  const totalSec = Math.round(ms / 1000)
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export const formatMsToInterval = formatDurationMs

export const isDurationCompatible = (
  a: number | null,
  b: number | null,
  toleranceSec: number = DEFAULT_DURATION_TOLERANCE_SEC
): boolean => {
  if (a == null || b == null) return true
  return Math.abs(a - b) <= toleranceSec
}
