import { CONTRACT_CONSTANTS } from './generatedConstants'
import {
  DEFAULT_DURATION_TOLERANCE_SEC,
  extractVersionTags,
  foldFullwidth,
  isDurationCompatible,
  normalizeText,
  normalizeTitle,
  parseDurationSec,
  primaryArtist,
  splitArtists,
} from './trackNormalizer'

export {
  DEFAULT_DURATION_TOLERANCE_SEC,
  extractVersionTags,
  isDurationCompatible,
  normalizeText,
  normalizeTitle,
  parseDurationSec,
  primaryArtist,
  splitArtists,
}

export type PlatformId = string
export type QualityId = Koda.Music.Quality

export const DEFAULT_PLATFORM_PRIORITY: readonly PlatformId[] = [...CONTRACT_CONSTANTS.platforms]
export const DEFAULT_RRF_K = 12
export const PREVIEW_DURATION_THRESHOLD_SEC = CONTRACT_CONSTANTS.audioValidation.minTrackDurationSec

export const PLATFORM_SHORT_LABELS: Readonly<Record<string, string>> = CONTRACT_CONSTANTS.platformLabels

export const QUALITY_RANK_ORDER: readonly QualityId[] = [...CONTRACT_CONSTANTS.audioQualities.order]

const QUALITY_RANK_MAP: Readonly<Record<QualityId, number>> = {
  '128k': CONTRACT_CONSTANTS.audioQualities.tiers['128k'].rank,
  '192k': CONTRACT_CONSTANTS.audioQualities.tiers['192k'].rank,
  '320k': CONTRACT_CONSTANTS.audioQualities.tiers['320k'].rank,
  wav: CONTRACT_CONSTANTS.audioQualities.tiers.wav.rank,
  flac: CONTRACT_CONSTANTS.audioQualities.tiers.flac.rank,
  flac24bit: CONTRACT_CONSTANTS.audioQualities.tiers.flac24bit.rank,
  dolby: CONTRACT_CONSTANTS.audioQualities.tiers.dolby.rank,
  master: CONTRACT_CONSTANTS.audioQualities.tiers.master.rank,
}

const QUALITY_DESC_LIST: readonly QualityId[] = [...CONTRACT_CONSTANTS.audioQualities.order].reverse()

const QUALITY_BADGE_LABELS: Readonly<Record<QualityId, string>> = {
  master: CONTRACT_CONSTANTS.audioQualities.tiers.master.badge,
  dolby: CONTRACT_CONSTANTS.audioQualities.tiers.dolby.badge,
  flac24bit: CONTRACT_CONSTANTS.audioQualities.tiers.flac24bit.badge,
  flac: CONTRACT_CONSTANTS.audioQualities.tiers.flac.badge,
  wav: CONTRACT_CONSTANTS.audioQualities.tiers.wav.badge,
  '320k': CONTRACT_CONSTANTS.audioQualities.tiers['320k'].badge,
  '192k': CONTRACT_CONSTANTS.audioQualities.tiers['192k'].badge,
  '128k': CONTRACT_CONSTANTS.audioQualities.tiers['128k'].badge,
}

const PREVIEW_TITLE_RE = /(?:试听版?|片段|高潮版|铃声|彩铃)|(?:^|[\s(\[\【\-_/·])preview(?:$|[\s)\]\】\-_/·])/i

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

export const getTrackBestQuality = (track: Koda.Music.MusicInfoOnline): QualityId | null => {
  const qualitys = track.meta.qualitys
  if (qualitys) {
    for (const q of QUALITY_DESC_LIST) {
      if (qualitys[q]) return q
    }
  }
  return inferQualityFromFileMeta(track.meta.ext, track.meta.bitrateLabel)
}

const readBooleanMeta = (meta: Koda.Music.MusicInfoMeta_online, key: string): boolean => {
  return meta[key] === true
}

export const isLikelyPreviewTrack = (
  track: Koda.Music.MusicInfoOnline,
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
  track: Koda.Music.MusicInfoOnline,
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

export interface PlatformSearchBatch<T extends Koda.Music.MusicInfoOnline = Koda.Music.MusicInfoOnline> {
  source: PlatformId
  extensionId?: string
  list: readonly T[]
}

export interface AggregatedVariant<T extends Koda.Music.MusicInfoOnline = Koda.Music.MusicInfoOnline> {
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

export interface AggregatedTrackGroup<T extends Koda.Music.MusicInfoOnline = Koda.Music.MusicInfoOnline> {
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

interface InternalVariant<T extends Koda.Music.MusicInfoOnline> extends AggregatedVariant<T> {
  inputOrder: number
  platformPriorityIndex: number
}

interface InternalCluster<T extends Koda.Music.MusicInfoOnline> {
  baseKey: string
  normalizedTitle: string
  normalizedArtist: string
  versionTags: string[]
  knownDurations: number[]
  variants: InternalVariant<T>[]
  seenTrackKeys: Set<string>
  firstInputOrder: number
}

const compareVariants = <T extends Koda.Music.MusicInfoOnline>(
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

export const aggregateSearchResults = <T extends Koda.Music.MusicInfoOnline = Koda.Music.MusicInfoOnline>(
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

export const aggregateTrackList = <T extends Koda.Music.MusicInfoOnline = Koda.Music.MusicInfoOnline>(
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
