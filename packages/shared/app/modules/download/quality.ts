import { createHash } from 'node:crypto'

import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'

export const DOWNLOAD_QUALITIES = CONTRACT_CONSTANTS.downloadQuality.downloadableQualities

const QUALITY_RANK = new Map<string, number>([
  ['128k', 1],
  ['320k', 2],
  ['flac', 3],
  ['flac24bit', 4],
])

const SAFE_ASSET_FILE_KEY_RE = /^[a-f0-9]{16,64}\.[a-z0-9]{2,5}$/

const normalizeQuality = (q: string): string => q.trim().toLowerCase()

const sanitizeExt = (ext: string, fallback: string): string => {
  const cleaned = ext.trim().toLowerCase().replace(/^\.+/, '').replace(/[^a-z0-9]/g, '').slice(0, 5)
  return cleaned.length >= 2 ? cleaned : fallback
}

export const qualityRank = (q: string): number => QUALITY_RANK.get(normalizeQuality(q)) ?? 0

export const maxQuality = (a: string, b: string): AnyListen.DownloadV2.DownloadQuality => {
  const normA = normalizeQuality(a)
  const normB = normalizeQuality(b)
  const rankA = QUALITY_RANK.get(normA) ?? 0
  const rankB = QUALITY_RANK.get(normB) ?? 0
  if (rankA === 0 && rankB === 0) return '128k'
  return (rankA >= rankB ? normA : normB) as AnyListen.DownloadV2.DownloadQuality
}

export const qualityFallbackChain = (
  requested: AnyListen.DownloadV2.DownloadQuality
): AnyListen.DownloadV2.DownloadQuality[] => {
  const rank = qualityRank(requested)
  if (rank === 0) return ['128k']
  const chain: AnyListen.DownloadV2.DownloadQuality[] = []
  for (let i = DOWNLOAD_QUALITIES.length - 1; i >= 0; i--) {
    const q = DOWNLOAD_QUALITIES[i]
    if (qualityRank(q) <= rank) chain.push(q)
  }
  return chain
}

export const isSafeAssetFileKey = (fileKey: string): boolean => SAFE_ASSET_FILE_KEY_RE.test(fileKey)

export const buildDownloadTrackKey = (musicInfo: AnyListen.Music.MusicInfo): string => {
  const source = musicInfo.meta.source
  const musicId = (musicInfo.meta.musicId ?? '').trim() || (musicInfo.id ?? '').trim()
  return `${source}:${musicId}`
}

export const buildAudioFileKey = (trackKey: string, quality: string, ext: string): string => {
  const digest = createHash('sha256').update(`${trackKey}::${normalizeQuality(quality)}`).digest('hex').slice(0, 32)
  return `${digest}.${sanitizeExt(ext, 'mp3')}`
}

export const buildCoverFileKey = (coverUrl: string, ext: string): string => {
  const digest = createHash('sha256').update(coverUrl).digest('hex').slice(0, 32)
  return `${digest}.${sanitizeExt(ext, 'jpg')}`
}
