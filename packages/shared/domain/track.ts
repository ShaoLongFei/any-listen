import {
  CONTRACT_CONSTANTS,
  type ContractAudioQuality,
} from '@koda/common/generatedConstants'
import {
  buildTrackId,
  extractPlatformTrackRef,
  type PlatformId,
  type PlatformTrackRef,
  type TrackId,
} from '@koda/common/trackId'
import {
  formatMsToInterval,
  parseIntervalToMs,
} from '@koda/common/trackNormalizer'

export {
  formatMsToInterval,
  parseIntervalToMs,
  type PlatformId,
  type PlatformTrackRef,
  type TrackId,
}

export type AudioQuality = ContractAudioQuality
export type AudioFormat = 'mp3' | 'flac' | 'wav' | 'm4a' | 'ogg'

const KNOWN_QUALITIES: ReadonlySet<string> = new Set<string>(CONTRACT_CONSTANTS.audioQualities.order)

export interface TrackQualityInfo {
  readonly sizeStr?: string | null
  readonly sizeBytes?: number | null
  readonly bitrateKbps?: number | null
  readonly format?: AudioFormat | null
  readonly hash?: string
  readonly extra?: Readonly<Record<string, string | null>>
}

export interface Track {
  readonly id: TrackId
  readonly ref: PlatformTrackRef
  readonly name: string
  readonly singer: string
  readonly albumName: string
  readonly durationMs: number | null
  readonly coverUrl: string | null
  readonly year?: number
  readonly trackNo?: number
  readonly discNo?: number
  readonly qualities: Readonly<Partial<Record<AudioQuality, TrackQualityInfo>>>
  readonly isPreview?: boolean
}

export interface TrackLyricsContent {
  readonly lyric: string
  readonly tlyric?: string | null
  readonly rlyric?: string | null
  readonly awlyric?: string | null
}

export interface TrackLyrics extends TrackLyricsContent {
  readonly trackId?: TrackId
  readonly raw?: TrackLyricsContent | null
}

export interface LegacyTrackMappingOptions {
  readonly createTime?: number
  readonly updateTime?: number
  readonly posTime?: number
}

const isAudioQuality = (value: string): value is AudioQuality => KNOWN_QUALITIES.has(value)

const detectPreviewFlag = (meta: Koda.Music.MusicInfoMeta_online): boolean => {
  return (
    meta.isPreview === true ||
    meta.preview === true ||
    meta.isTrial === true ||
    meta.trial === true ||
    meta.pay === 'preview'
  )
}

const normalizeOptionalInt = (value: unknown, min: number): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) return undefined
  return Math.trunc(value)
}

const mapLegacyQualitiesToDomain = (
  rawQualitys: Koda.Music.MusicQualityType | undefined
): Partial<Record<AudioQuality, TrackQualityInfo>> => {
  const qualities: Partial<Record<AudioQuality, TrackQualityInfo>> = {}
  if (!rawQualitys) return qualities

  for (const [key, entry] of Object.entries(rawQualitys)) {
    if (!isAudioQuality(key) || !entry || typeof entry !== 'object') continue
    const extra: Record<string, string | null> = {}
    let hash: string | undefined
    for (const [field, val] of Object.entries(entry)) {
      if (field === 'sizeStr') continue
      if (field === 'hash' && typeof val === 'string' && val.trim().length > 0) {
        hash = val.trim()
        continue
      }
      if (typeof val === 'string' || val === null) {
        extra[field] = val
      }
    }
    const tierExt = CONTRACT_CONSTANTS.audioQualities.tiers[key].ext as AudioFormat
    qualities[key] = {
      sizeStr: entry.sizeStr ?? null,
      format: tierExt,
      ...(hash ? { hash } : {}),
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    }
  }
  return qualities
}

const mapDomainQualitiesToLegacy = (
  qualities: Readonly<Partial<Record<AudioQuality, TrackQualityInfo>>>
): Koda.Music.MusicQualityType => {
  const out: Koda.Music.MusicQualityType = {}
  for (const [key, info] of Object.entries(qualities)) {
    if (!isAudioQuality(key) || !info) continue
    const legacyEntry: { sizeStr: string | null; [key: string]: string | null } = {
      sizeStr: info.sizeStr ?? null,
    }
    if (info.hash) {
      legacyEntry.hash = info.hash
    }
    if (info.extra) {
      for (const [extraKey, extraVal] of Object.entries(info.extra)) {
        legacyEntry[extraKey] = extraVal
      }
    }
    out[key] = legacyEntry
  }
  return out
}

export const musicInfoToTrack = (musicInfo: Koda.Music.MusicInfo): Track => {
  const ref = extractPlatformTrackRef(musicInfo)
  const id = buildTrackId(ref)
  const meta = musicInfo.meta

  const rawInterval = musicInfo.interval
  const metaIntervalSec =
    typeof meta._interval === 'number' && Number.isFinite(meta._interval) && meta._interval > 0
      ? Math.round(meta._interval)
      : null
  const durationMs =
    parseIntervalToMs(rawInterval) ?? (metaIntervalSec != null ? metaIntervalSec * 1000 : null)

  const coverUrl =
    typeof meta.picUrl === 'string' && meta.picUrl.trim().length > 0 ? meta.picUrl.trim() : null

  const year = normalizeOptionalInt(meta.year, 1)
  const trackNo = normalizeOptionalInt(meta.trackNo, 1)
  const discNo = normalizeOptionalInt(meta.discNo, 1)
  const isPreview = detectPreviewFlag(meta)

  return {
    id,
    ref,
    name: musicInfo.name,
    singer: musicInfo.singer,
    albumName: meta.albumName ?? '',
    durationMs,
    coverUrl,
    ...(year !== undefined ? { year } : {}),
    ...(trackNo !== undefined ? { trackNo } : {}),
    ...(discNo !== undefined ? { discNo } : {}),
    qualities: mapLegacyQualitiesToDomain(meta.qualitys),
    ...(isPreview ? { isPreview: true } : {}),
  }
}

export const trackToMusicInfo = (
  track: Track,
  options: LegacyTrackMappingOptions = {}
): Koda.Music.MusicInfo => {
  const { ref } = track
  const baseMeta: Koda.Music.MusicInfoMeta_online = {
    source: ref.platform,
    musicId: '',
    albumName: track.albumName,
    picUrl: track.coverUrl,
    qualitys: mapDomainQualitiesToLegacy(track.qualities),
    createTime: options.createTime ?? 0,
    updateTime: options.updateTime ?? 0,
    posTime: options.posTime ?? 0,
  }

  if (track.year !== undefined) baseMeta.year = track.year
  if (track.trackNo !== undefined) baseMeta.trackNo = track.trackNo
  if (track.discNo !== undefined) baseMeta.discNo = track.discNo
  if (track.isPreview) baseMeta.isPreview = true

  switch (ref.platform) {
    case 'wy':
      baseMeta.musicId = ref.songId
      if (ref.albumId) baseMeta.albumId = ref.albumId
      if (ref.artistIds && ref.artistIds.length > 0) {
        baseMeta.wyArtistId = ref.artistIds[0]
      }
      break
    case 'tx':
      baseMeta.musicId = ref.songMid
      baseMeta.songMid = ref.songMid
      if (ref.songId) baseMeta.songId = ref.songId
      if (ref.mediaMid) baseMeta.strMediaMid = ref.mediaMid
      if (ref.albumMid) baseMeta.albumMid = ref.albumMid
      break
    case 'kg':
      baseMeta.musicId = ref.audioId ?? ''
      if (ref.fileHash) baseMeta.hash = ref.fileHash
      if (ref.albumId) baseMeta.albumId = ref.albumId
      if (ref.albumAudioId) baseMeta.albumAudioId = ref.albumAudioId
      break
    case 'kw':
      baseMeta.musicId = ref.songId
      if (ref.albumId) baseMeta.albumId = ref.albumId
      break
    case 'mg':
      baseMeta.musicId = ref.songId
      if (ref.copyrightId) baseMeta.copyrightId = ref.copyrightId
      if (ref.albumId) baseMeta.albumId = ref.albumId
      if (ref.lrcUrl) baseMeta.lrcUrl = ref.lrcUrl
      if (ref.mrcUrl) baseMeta.mrcUrl = ref.mrcUrl
      if (ref.trcUrl) baseMeta.trcUrl = ref.trcUrl
      break
  }

  return {
    id: track.id,
    name: track.name,
    singer: track.singer,
    interval: formatMsToInterval(track.durationMs),
    meta: baseMeta,
  }
}
