import { QUALITYS } from './constants'

export type PlatformId = string
export type QualityId = AnyListen.Music.Quality

export const DEFAULT_PLATFORM_PRIORITY: readonly PlatformId[] = ['wy', 'tx', 'kg', 'kw', 'mg'] as const
export const DEFAULT_DURATION_TOLERANCE_SEC = 5
export const DEFAULT_RRF_K = 12
export const PREVIEW_DURATION_THRESHOLD_SEC = 45

export const PLATFORM_SHORT_LABELS: Readonly<Record<string, string>> = {
  wy: '网易',
  tx: 'QQ',
  kg: '酷狗',
  kw: '酷我',
  mg: '咪咕',
}

export const QUALITY_RANK_ORDER: readonly QualityId[] = [...QUALITYS]

const QUALITY_RANK_MAP: Readonly<Record<QualityId, number>> = {
  '128k': 1,
  '192k': 2,
  '320k': 3,
  wav: 4,
  flac: 5,
  flac24bit: 6,
  dolby: 7,
  master: 8,
}

const QUALITY_DESC_LIST: readonly QualityId[] = [
  'master',
  'dolby',
  'flac24bit',
  'flac',
  'wav',
  '320k',
  '192k',
  '128k',
]

const QUALITY_BADGE_LABELS: Readonly<Record<QualityId, string>> = {
  master: 'Master',
  dolby: 'Dolby',
  flac24bit: 'Hi-Res',
  flac: 'FLAC',
  wav: 'WAV',
  '320k': '320k',
  '192k': '192k',
  '128k': '128k',
}

const PUNCT_RE = /[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\u2026\s]+/g
const ARTIST_SPLIT_RE = /[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+/i

const BRACKET_EDITORIAL_OR_VERSION_RE =
  /[\s]*[\(\[\【](?:[^)\]\】]*(?:live|现场|演唱会|音乐会|巡演|concert|tour|stage|session|acoustic|unplugged|stripped|不插电|原声版|木吉他|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track|remix|rmx|club\s*mix|extended\s*mix|mashup|混音|重混|电音|dj|串烧|慢摇|cover|翻唱|翻自|戏腔|demo|小样|试听|完整版|正式版|官方版|原版|女声版|男声版|童声版|吉他版|钢琴版|变速|倍速|加速|降速|慢速|升调|降调|sped\s*up|speed\s*up|slowed|nightcore|remaster(?:ed)?|explicit|official|audio|studio|电影|电视剧|影视|动漫|游戏|插曲|主题曲|片尾曲|片头曲|推广曲|宣传曲|原声带|ost|feat\.?|ft\.?)[^)\]\】]*)[\)\]\】]/gi

const DASH_SUFFIX_RE =
  /\s*[-—]\s*(?:(?:live|现场|演唱会|伴奏|纯音乐|instrumental|inst\.?|acoustic|unplugged|dj|remix|rmx|cover|翻唱|demo|小样|试听|钢琴版|吉他版|完整版|正式版|remaster(?:ed)?).*)$/i

const PREVIEW_TITLE_RE = /(?:试听版?|片段|高潮版|铃声|彩铃)|(?:^|[\s(\[\【\-_/·])preview(?:$|[\s)\]\】\-_/·])/i

interface VersionTagPattern {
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

const foldFullwidth = (input: string): string => {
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

export const isDurationCompatible = (
  a: number | null,
  b: number | null,
  toleranceSec: number = DEFAULT_DURATION_TOLERANCE_SEC
): boolean => {
  if (a == null || b == null) return true
  return Math.abs(a - b) <= toleranceSec
}

export const getQualityRank = (quality: QualityId | null | undefined): number => {
  if (!quality) return 0
  return QUALITY_RANK_MAP[quality] ?? 0
}

export const formatQualityBadge = (quality: QualityId | null | undefined): string | null => {
  if (!quality) return null
  return QUALITY_BADGE_LABELS[quality] ?? null
}

export const getPlatformShortLabel = (platformId: string, fallbackName?: string): string => {
  const key = platformId.toLowerCase()
  return PLATFORM_SHORT_LABELS[key] ?? (fallbackName && fallbackName.trim() ? fallbackName.trim() : platformId)
}

const inferQualityFromFileMeta = (ext?: string, bitrateLabel?: string | null): QualityId | null => {
  const lowerExt = ext?.trim().toLowerCase() ?? ''
  const lowerBitrate = bitrateLabel?.trim().toLowerCase() ?? ''
  if (lowerBitrate && lowerBitrate in QUALITY_RANK_MAP) {
    return lowerBitrate as QualityId
  }
  if (lowerExt === 'flac') {
    if (lowerBitrate.includes('24')) return 'flac24bit'
    return 'flac'
  }
  if (lowerExt === 'wav') return 'wav'
  if (lowerBitrate.includes('320')) return '320k'
  if (lowerBitrate.includes('192')) return '192k'
  if (lowerBitrate.includes('128')) return '128k'
  return null
}

export const getTrackBestQuality = (track: AnyListen.Music.MusicInfoOnline): QualityId | null => {
  const qualitys = track.meta.qualitys
  if (qualitys) {
    for (const q of QUALITY_DESC_LIST) {
      if (qualitys[q]) return q
    }
  }
  return inferQualityFromFileMeta(track.meta.ext, track.meta.bitrateLabel)
}

const readBooleanMeta = (meta: AnyListen.Music.MusicInfoMeta_online, key: string): boolean => {
  return meta[key] === true
}

export const isLikelyPreviewTrack = (
  track: AnyListen.Music.MusicInfoOnline,
  durationSec: number | null = parseDurationSec(track.interval)
): boolean => {
  const meta = track.meta
  if (
    readBooleanMeta(meta, 'isPreview') ||
    readBooleanMeta(meta, 'preview') ||
    readBooleanMeta(meta, 'isTrial') ||
    readBooleanMeta(meta, 'trial') ||
    meta.pay === 'preview'
  ) {
    return true
  }
  if (durationSec != null && durationSec > 0 && durationSec <= PREVIEW_DURATION_THRESHOLD_SEC) {
    return true
  }
  return PREVIEW_TITLE_RE.test(foldFullwidth(track.name.normalize('NFKC')))
}

const scoreMetadataCompleteness = (
  track: AnyListen.Music.MusicInfoOnline,
  durationSec: number | null
): number => {
  let score = 0
  const picUrl = typeof track.meta.picUrl === 'string' ? track.meta.picUrl.trim() : ''
  if (picUrl.length > 0) score += 20
  if (track.meta.albumName.trim().length > 0) score += 15
  if (durationSec != null) score += 10
  if (track.singer.trim().length > 0) score += 5
  if (track.meta.musicId.trim().length > 0) score += 3
  if (typeof track.meta.year === 'number' && track.meta.year > 0) score += 2
  const qualityCount = track.meta.qualitys ? Object.keys(track.meta.qualitys).length : 0
  score += Math.min(qualityCount, 5) * 2
  return score
}

export interface PlatformSearchBatch<T extends AnyListen.Music.MusicInfoOnline = AnyListen.Music.MusicInfoOnline> {
  source: PlatformId
  extensionId?: string
  list: readonly T[]
}

export interface AggregatedVariant<T extends AnyListen.Music.MusicInfoOnline = AnyListen.Music.MusicInfoOnline> {
  track: T
  source: PlatformId
  extensionId?: string
  rank: number
  bestQuality: QualityId | null
  qualityRank: number
  durationSec: number | null
  isPreview: boolean
  score: number
}

export interface AggregatedTrackGroup<T extends AnyListen.Music.MusicInfoOnline = AnyListen.Music.MusicInfoOnline> {
  groupKey: string
  canonical: T
  platforms: PlatformId[]
  bestQuality: QualityId | null
  variants: T[]
  variantDetails: AggregatedVariant<T>[]
  normalizedTitle: string
  normalizedArtist: string
  versionTags: string[]
  bestRank: number
  relevanceScore: number
}

export interface AggregateSearchOptions {
  platformPriority?: readonly PlatformId[]
  durationToleranceSec?: number
  rrfK?: number
}

interface InternalVariant<T extends AnyListen.Music.MusicInfoOnline> extends AggregatedVariant<T> {
  inputOrder: number
  platformPriorityIndex: number
}

interface InternalCluster<T extends AnyListen.Music.MusicInfoOnline> {
  baseKey: string
  normalizedTitle: string
  normalizedArtist: string
  versionTags: string[]
  knownDurations: number[]
  variants: InternalVariant<T>[]
  seenTrackKeys: Set<string>
  firstInputOrder: number
}

const compareVariants = <T extends AnyListen.Music.MusicInfoOnline>(
  a: InternalVariant<T>,
  b: InternalVariant<T>
): number => {
  if (b.score !== a.score) return b.score - a.score
  if (b.qualityRank !== a.qualityRank) return b.qualityRank - a.qualityRank
  if (a.platformPriorityIndex !== b.platformPriorityIndex) {
    return a.platformPriorityIndex - b.platformPriorityIndex
  }
  if (a.rank !== b.rank) return a.rank - b.rank
  if (a.inputOrder !== b.inputOrder) return a.inputOrder - b.inputOrder
  return a.track.id.localeCompare(b.track.id)
}

export const aggregateSearchResults = <T extends AnyListen.Music.MusicInfoOnline = AnyListen.Music.MusicInfoOnline>(
  batches: readonly PlatformSearchBatch<T>[],
  options: AggregateSearchOptions = {}
): AggregatedTrackGroup<T>[] => {
  const priorityList = options.platformPriority ?? DEFAULT_PLATFORM_PRIORITY
  const priorityMap = new Map<string, number>()
  priorityList.forEach((id, idx) => priorityMap.set(id.toLowerCase(), idx))
  const toleranceSec = Math.max(0, options.durationToleranceSec ?? DEFAULT_DURATION_TOLERANCE_SEC)
  const rrfK = Math.max(1, options.rrfK ?? DEFAULT_RRF_K)

  const clustersByBaseKey = new Map<string, InternalCluster<T>[]>()
  const allClusters: InternalCluster<T>[] = []
  let inputOrder = 0

  for (const batch of batches) {
    const batchSource = batch.source || ''
    for (let rank = 0; rank < batch.list.length; rank++) {
      const track = batch.list[rank]
      if (!track || !track.name) continue

      const source = (track.meta.source || batchSource || 'unknown').trim()
      const normalizedTitle = normalizeTitle(track.name)
      const normalizedArtist = primaryArtist(track.singer)
      const versionTags = extractVersionTags(track.name)
      const versionSig = versionTags.join('+')
      const safeTitle = normalizedTitle || `id:${track.id}`
      const baseKey = `${safeTitle}|${normalizedArtist}|${versionSig}`

      const durationSec = parseDurationSec(track.interval)
      const bestQuality = getTrackBestQuality(track)
      const qualityRank = getQualityRank(bestQuality)
      const isPreview = isLikelyPreviewTrack(track, durationSec)
      const score =
        (isPreview ? 0 : 1000) +
        qualityRank * 100 +
        scoreMetadataCompleteness(track, durationSec)

      const platformPriorityIndex = priorityMap.get(source.toLowerCase()) ?? priorityList.length + 1
      const trackUniqueKey = `${source}::${track.id}`

      const variant: InternalVariant<T> = {
        track,
        source,
        extensionId: batch.extensionId,
        rank,
        bestQuality,
        qualityRank,
        durationSec,
        isPreview,
        score,
        inputOrder: inputOrder++,
        platformPriorityIndex,
      }

      let bucket = clustersByBaseKey.get(baseKey)
      if (!bucket) {
        bucket = []
        clustersByBaseKey.set(baseKey, bucket)
      }

      let matchedCluster: InternalCluster<T> | null = null
      for (const cluster of bucket) {
        const compatible = cluster.knownDurations.every((d) =>
          isDurationCompatible(d, durationSec, toleranceSec)
        )
        if (compatible) {
          matchedCluster = cluster
          break
        }
      }

      if (!matchedCluster) {
        matchedCluster = {
          baseKey,
          normalizedTitle: safeTitle,
          normalizedArtist,
          versionTags,
          knownDurations: [],
          variants: [],
          seenTrackKeys: new Set<string>(),
          firstInputOrder: variant.inputOrder,
        }
        bucket.push(matchedCluster)
        allClusters.push(matchedCluster)
      }

      if (matchedCluster.seenTrackKeys.has(trackUniqueKey)) {
        continue
      }
      matchedCluster.seenTrackKeys.add(trackUniqueKey)
      if (durationSec != null) {
        matchedCluster.knownDurations.push(durationSec)
      }
      matchedCluster.variants.push(variant)
    }
  }

  interface RankedGroup {
    group: AggregatedTrackGroup<T>
    bestQualityRank: number
    canonicalScore: number
    firstInputOrder: number
  }

  const rankedGroups: RankedGroup[] = allClusters.map((cluster, clusterIdx) => {
    const sortedVariants = [...cluster.variants].sort(compareVariants)
    const canonical = sortedVariants[0].track

    const platforms: PlatformId[] = []
    const seenPlatforms = new Set<string>()
    const bestRankByPlatform = new Map<string, number>()

    let bestQuality: QualityId | null = null
    let bestQualityRank = 0
    let bestRank = Number.POSITIVE_INFINITY

    for (const v of sortedVariants) {
      if (!seenPlatforms.has(v.source)) {
        seenPlatforms.add(v.source)
        platforms.push(v.source)
      }
      const prevRank = bestRankByPlatform.get(v.source)
      if (prevRank == null || v.rank < prevRank) {
        bestRankByPlatform.set(v.source, v.rank)
      }
      if (v.rank < bestRank) {
        bestRank = v.rank
      }
      if (v.qualityRank > bestQualityRank) {
        bestQualityRank = v.qualityRank
        bestQuality = v.bestQuality
      }
    }

    let relevanceScore = 0
    for (const platformRank of bestRankByPlatform.values()) {
      relevanceScore += 1 / (rrfK + platformRank)
    }

    const variantDetails: AggregatedVariant<T>[] = sortedVariants.map((v) => ({
      track: v.track,
      source: v.source,
      extensionId: v.extensionId,
      rank: v.rank,
      bestQuality: v.bestQuality,
      qualityRank: v.qualityRank,
      durationSec: v.durationSec,
      isPreview: v.isPreview,
      score: v.score,
    }))

    const durationBucketTag =
      cluster.knownDurations.length > 0
        ? String(Math.min(...cluster.knownDurations))
        : `u${clusterIdx}`

    const group: AggregatedTrackGroup<T> = {
      groupKey: `${cluster.baseKey}#${durationBucketTag}`,
      canonical,
      platforms,
      bestQuality,
      variants: sortedVariants.map((v) => v.track),
      variantDetails,
      normalizedTitle: cluster.normalizedTitle,
      normalizedArtist: cluster.normalizedArtist,
      versionTags: cluster.versionTags,
      bestRank: Number.isFinite(bestRank) ? bestRank : 0,
      relevanceScore,
    }

    return {
      group,
      bestQualityRank,
      canonicalScore: sortedVariants[0].score,
      firstInputOrder: cluster.firstInputOrder,
    }
  })

  rankedGroups.sort((a, b) => {
    const relDiff = b.group.relevanceScore - a.group.relevanceScore
    if (Math.abs(relDiff) > 1e-12) return relDiff
    if (a.group.bestRank !== b.group.bestRank) return a.group.bestRank - b.group.bestRank
    if (b.group.platforms.length !== a.group.platforms.length) {
      return b.group.platforms.length - a.group.platforms.length
    }
    if (b.bestQualityRank !== a.bestQualityRank) return b.bestQualityRank - a.bestQualityRank
    if (b.canonicalScore !== a.canonicalScore) return b.canonicalScore - a.canonicalScore
    if (a.firstInputOrder !== b.firstInputOrder) return a.firstInputOrder - b.firstInputOrder
    return a.group.groupKey.localeCompare(b.group.groupKey)
  })

  return rankedGroups.map((entry) => entry.group)
}

export const aggregateTrackList = <T extends AnyListen.Music.MusicInfoOnline = AnyListen.Music.MusicInfoOnline>(
  tracks: readonly T[],
  options: AggregateSearchOptions = {}
): AggregatedTrackGroup<T>[] => {
  const bySource = new Map<string, T[]>()
  for (const track of tracks) {
    const source = track.meta.source || 'unknown'
    let list = bySource.get(source)
    if (!list) {
      list = []
      bySource.set(source, list)
    }
    list.push(track)
  }
  const batches: PlatformSearchBatch<T>[] = []
  for (const [source, list] of bySource.entries()) {
    batches.push({ source, list })
  }
  return aggregateSearchResults(batches, options)
}
