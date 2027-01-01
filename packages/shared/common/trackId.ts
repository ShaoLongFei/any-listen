import { CONTRACT_CONSTANTS, type ContractPlatformId } from './generatedConstants'

export type PlatformId = ContractPlatformId
export type TrackId = string

const KNOWN_PLATFORM_SET: ReadonlySet<string> = new Set<string>(CONTRACT_CONSTANTS.platforms)
const PLATFORM_SEGMENT_RE = /^[a-z0-9][a-z0-9_-]*$/
const WHITESPACE_OR_CONTROL_RE = /[\s\u0000-\u001f\u007f]/
const KG_HEX_HASH_RE = /^[a-f0-9]{8,}$/i

export type PlatformTrackRef =
  | {
      readonly platform: 'wy'
      readonly songId: string
      readonly albumId?: string
      readonly artistIds?: readonly string[]
    }
  | {
      readonly platform: 'tx'
      readonly songMid: string
      readonly songId?: string
      readonly mediaMid?: string
      readonly albumMid?: string
    }
  | {
      readonly platform: 'kg'
      readonly audioId?: string
      readonly fileHash?: string
      readonly albumId?: string
      readonly albumAudioId?: string
    }
  | {
      readonly platform: 'kw'
      readonly songId: string
      readonly albumId?: string
    }
  | {
      readonly platform: 'mg'
      readonly songId: string
      readonly copyrightId?: string
      readonly albumId?: string
      readonly lrcUrl?: string
      readonly mrcUrl?: string
      readonly trcUrl?: string
    }

export interface ParsedTrackId {
  readonly platform: string
  readonly nativeId: string
  readonly audioId?: string
  readonly fileHash?: string
}

export interface TrackIdMusicInfoLike {
  readonly id?: string | null
  readonly meta?: {
    readonly source?: string | null
    readonly musicId?: string | null
    readonly songMid?: string | null
    readonly songId?: string | null
    readonly strMediaMid?: string | null
    readonly albumMid?: string | null
    readonly albumId?: string | number | null
    readonly albumAudioId?: string | number | null
    readonly wyArtistId?: string | number | null
    readonly hash?: string | null
    readonly copyrightId?: string | null
    readonly lrcUrl?: string | null
    readonly mrcUrl?: string | null
    readonly trcUrl?: string | null
    readonly [key: string]: unknown
  } | null
}

export const isKnownPlatformId = (value: string): value is PlatformId => KNOWN_PLATFORM_SET.has(value)

const toOptionalString = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return undefined
}

const stripPlatformPrefixes = (raw: string, platform: string): string => {
  let current = raw.trim()
  if (!current || !platform) return current
  const colonPrefix = `${platform}:`
  const underscorePrefix = `${platform}_`
  while (current.length > 0) {
    const lower = current.toLowerCase()
    if (lower.startsWith(colonPrefix)) {
      current = current.slice(colonPrefix.length).trim()
      continue
    }
    if (lower.startsWith(underscorePrefix)) {
      current = current.slice(underscorePrefix.length).trim()
      continue
    }
    break
  }
  return current
}

const normalizeKgAudioId = (raw?: string | null): string => {
  const cleaned = stripPlatformPrefixes(raw ?? '', 'kg')
  return cleaned === '0' ? '' : cleaned
}

const normalizeKgHash = (raw?: string | null): string => {
  let cleaned = (raw ?? '').trim()
  if (cleaned.toLowerCase().startsWith('hash:')) {
    cleaned = cleaned.slice(5).trim()
  }
  return cleaned
}

const parseKgRemainder = (remainder: string): { audioId: string; fileHash: string } => {
  const trimmed = stripPlatformPrefixes(remainder, 'kg')
  if (!trimmed) return { audioId: '', fileHash: '' }

  const lower = trimmed.toLowerCase()
  if (lower.startsWith('hash:')) {
    return { audioId: '', fileHash: normalizeKgHash(trimmed.slice(5)) }
  }

  const colonIdx = trimmed.indexOf(':')
  if (colonIdx !== -1) {
    const left = normalizeKgAudioId(trimmed.slice(0, colonIdx))
    const right = normalizeKgHash(trimmed.slice(colonIdx + 1))
    return { audioId: left, fileHash: right }
  }

  const underscoreIdx = trimmed.indexOf('_')
  if (underscoreIdx !== -1) {
    const leftRaw = trimmed.slice(0, underscoreIdx).trim()
    const rightRaw = trimmed.slice(underscoreIdx + 1).trim()
    if (rightRaw && (/^\d*$/.test(leftRaw) || KG_HEX_HASH_RE.test(rightRaw))) {
      return {
        audioId: normalizeKgAudioId(leftRaw),
        fileHash: normalizeKgHash(rightRaw),
      }
    }
  }

  return { audioId: normalizeKgAudioId(trimmed), fileHash: '' }
}

const formatKgTrackId = (audioIdRaw?: string | null, fileHashRaw?: string | null): TrackId => {
  let audioId = normalizeKgAudioId(audioIdRaw)
  let fileHash = normalizeKgHash(fileHashRaw)

  if (!fileHash && audioId && (audioId.includes(':') || audioId.includes('_'))) {
    const parsed = parseKgRemainder(audioId)
    audioId = parsed.audioId
    fileHash = parsed.fileHash
  }

  if (audioId && fileHash) {
    return `kg:${audioId}:${fileHash}`
  }
  if (fileHash) {
    return `kg:hash:${fileHash}`
  }
  if (audioId) {
    return `kg:${audioId}`
  }
  throw new Error('Cannot build kg TrackId: missing both audioId and fileHash')
}

export const buildTrackId = (ref: PlatformTrackRef): TrackId => {
  switch (ref.platform) {
    case 'wy': {
      const songId = stripPlatformPrefixes(ref.songId, 'wy')
      if (!songId) throw new Error('Cannot build wy TrackId: songId is empty')
      return `wy:${songId}`
    }
    case 'tx': {
      const primary = stripPlatformPrefixes(ref.songMid, 'tx') || stripPlatformPrefixes(ref.songId ?? '', 'tx')
      if (!primary) throw new Error('Cannot build tx TrackId: songMid is empty')
      return `tx:${primary}`
    }
    case 'kg':
      return formatKgTrackId(ref.audioId, ref.fileHash)
    case 'kw': {
      const songId = stripPlatformPrefixes(ref.songId, 'kw')
      if (!songId) throw new Error('Cannot build kw TrackId: songId is empty')
      return `kw:${songId}`
    }
    case 'mg': {
      const songId = stripPlatformPrefixes(ref.songId, 'mg')
      if (!songId) throw new Error('Cannot build mg TrackId: songId is empty')
      return `mg:${songId}`
    }
  }
}

export const canonicalizeTrackId = (rawId: string, platformHint?: string | null): TrackId => {
  const trimmed = rawId.trim()
  if (!trimmed) {
    throw new Error('Cannot canonicalize empty TrackId')
  }

  let platform = (platformHint ?? '').trim().toLowerCase()
  let remainder = trimmed

  if (!platform) {
    const colonIdx = trimmed.indexOf(':')
    if (colonIdx > 0) {
      const prefix = trimmed.slice(0, colonIdx).toLowerCase()
      if (PLATFORM_SEGMENT_RE.test(prefix)) {
        platform = prefix
        remainder = trimmed.slice(colonIdx + 1)
      }
    }
  }

  if (!platform) {
    const underscoreIdx = trimmed.indexOf('_')
    if (underscoreIdx > 0) {
      const prefix = trimmed.slice(0, underscoreIdx).toLowerCase()
      if (isKnownPlatformId(prefix)) {
        platform = prefix
        remainder = trimmed.slice(underscoreIdx + 1)
      }
    }
  }

  if (!platform) {
    throw new Error(`Cannot infer platform for TrackId: "${rawId}"`)
  }
  if (!PLATFORM_SEGMENT_RE.test(platform)) {
    throw new Error(`Invalid platform identifier: "${platform}"`)
  }

  if (platform === 'kg') {
    const parsed = parseKgRemainder(remainder)
    return formatKgTrackId(parsed.audioId, parsed.fileHash)
  }

  const nativeId = stripPlatformPrefixes(remainder, platform)
  if (!nativeId) {
    throw new Error(`Cannot canonicalize ${platform} TrackId: native identifier is empty`)
  }
  return `${platform}:${nativeId}`
}

export const parseTrackId = (trackId: string): ParsedTrackId | null => {
  if (typeof trackId !== 'string' || trackId.length === 0 || WHITESPACE_OR_CONTROL_RE.test(trackId)) {
    return null
  }
  const colonIdx = trackId.indexOf(':')
  if (colonIdx <= 0 || colonIdx === trackId.length - 1) return null

  const platform = trackId.slice(0, colonIdx)
  const rest = trackId.slice(colonIdx + 1)
  if (!PLATFORM_SEGMENT_RE.test(platform) || !rest) return null

  const lowerRest = rest.toLowerCase()
  if (lowerRest.startsWith(`${platform}:`) || lowerRest.startsWith(`${platform}_`)) {
    return null
  }

  if (platform === 'kg') {
    if (rest.startsWith('hash:')) {
      const fileHash = rest.slice(5)
      if (!fileHash || fileHash.includes(':')) return null
      return { platform, nativeId: rest, fileHash }
    }
    const secondColon = rest.indexOf(':')
    if (secondColon !== -1) {
      const audioId = rest.slice(0, secondColon)
      const fileHash = rest.slice(secondColon + 1)
      if (!audioId || audioId === '0' || !fileHash || fileHash.includes(':')) return null
      return { platform, nativeId: rest, audioId, fileHash }
    }
    if (rest === '0') return null
    return { platform, nativeId: rest, audioId: rest }
  }

  return { platform, nativeId: rest }
}

export const isCanonicalTrackId = (value: string): boolean => {
  const parsed = parseTrackId(value)
  if (!parsed) return false
  try {
    return canonicalizeTrackId(value, parsed.platform) === value
  } catch {
    return false
  }
}

export const buildTrackIdFromMusicInfo = (musicInfo: TrackIdMusicInfoLike): TrackId => {
  const meta = musicInfo.meta ?? undefined
  const platform = (meta?.source ?? '').trim().toLowerCase()
  const rawMusicId = toOptionalString(meta?.musicId)
  const rawId = toOptionalString(musicInfo.id)

  if (platform === 'kg') {
    let audioId = normalizeKgAudioId(rawMusicId)
    let fileHash = normalizeKgHash(toOptionalString(meta?.hash))

    if ((!audioId || !fileHash) && rawId) {
      const parsedFromId = parseKgRemainder(rawId)
      if (!audioId && parsedFromId.audioId) audioId = parsedFromId.audioId
      if (!fileHash && parsedFromId.fileHash) fileHash = parsedFromId.fileHash
    }

    if (audioId || fileHash) {
      return formatKgTrackId(audioId, fileHash)
    }
    if (rawId) {
      return canonicalizeTrackId(rawId, 'kg')
    }
    throw new Error('Cannot build kg TrackId from musicInfo: missing audioId, hash, and id')
  }

  if (platform === 'tx') {
    const candidate =
      toOptionalString(meta?.songMid) ?? rawMusicId ?? rawId ?? toOptionalString(meta?.songId)
    if (!candidate) {
      throw new Error('Cannot build tx TrackId from musicInfo: missing songMid, musicId, and id')
    }
    return canonicalizeTrackId(candidate, 'tx')
  }

  if (platform) {
    const candidate = rawMusicId ?? rawId
    if (!candidate) {
      throw new Error(`Cannot build ${platform} TrackId from musicInfo: missing musicId and id`)
    }
    return canonicalizeTrackId(candidate, platform)
  }

  if (rawId) {
    return canonicalizeTrackId(rawId)
  }
  throw new Error('Cannot build TrackId from musicInfo: missing source and id')
}

export const tryExtractPlatformTrackRef = (musicInfo: TrackIdMusicInfoLike): PlatformTrackRef | null => {
  const meta = musicInfo.meta ?? undefined
  const platform = (meta?.source ?? '').trim().toLowerCase()
  if (!isKnownPlatformId(platform)) return null

  const rawMusicId = toOptionalString(meta?.musicId)
  const rawId = toOptionalString(musicInfo.id)

  switch (platform) {
    case 'wy': {
      const songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'wy')
      if (!songId) return null
      const albumId = toOptionalString(meta?.albumId)
      const wyArtistId = toOptionalString(meta?.wyArtistId)
      return {
        platform: 'wy',
        songId,
        ...(albumId ? { albumId } : {}),
        ...(wyArtistId ? { artistIds: [wyArtistId] } : {}),
      }
    }
    case 'tx': {
      const songMid = stripPlatformPrefixes(
        toOptionalString(meta?.songMid) ?? rawMusicId ?? rawId ?? toOptionalString(meta?.songId) ?? '',
        'tx'
      )
      if (!songMid) return null
      const songId = toOptionalString(meta?.songId)
      const mediaMid = toOptionalString(meta?.strMediaMid)
      const albumMid = toOptionalString(meta?.albumMid)
      return {
        platform: 'tx',
        songMid,
        ...(songId ? { songId } : {}),
        ...(mediaMid ? { mediaMid } : {}),
        ...(albumMid ? { albumMid } : {}),
      }
    }
    case 'kg': {
      let audioId = normalizeKgAudioId(rawMusicId)
      let fileHash = normalizeKgHash(toOptionalString(meta?.hash))
      if ((!audioId || !fileHash) && rawId) {
        const parsedFromId = parseKgRemainder(rawId)
        if (!audioId && parsedFromId.audioId) audioId = parsedFromId.audioId
        if (!fileHash && parsedFromId.fileHash) fileHash = parsedFromId.fileHash
      }
      if (!audioId && !fileHash) return null
      const albumId = toOptionalString(meta?.albumId)
      const albumAudioId = toOptionalString(meta?.albumAudioId)
      return {
        platform: 'kg',
        ...(audioId ? { audioId } : {}),
        ...(fileHash ? { fileHash } : {}),
        ...(albumId ? { albumId } : {}),
        ...(albumAudioId ? { albumAudioId } : {}),
      }
    }
    case 'kw': {
      const songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'kw')
      if (!songId) return null
      const albumId = toOptionalString(meta?.albumId)
      return {
        platform: 'kw',
        songId,
        ...(albumId ? { albumId } : {}),
      }
    }
    case 'mg': {
      const songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'mg')
      if (!songId) return null
      const copyrightId = toOptionalString(meta?.copyrightId)
      const albumId = toOptionalString(meta?.albumId)
      const lrcUrl = toOptionalString(meta?.lrcUrl)
      const mrcUrl = toOptionalString(meta?.mrcUrl)
      const trcUrl = toOptionalString(meta?.trcUrl)
      return {
        platform: 'mg',
        songId,
        ...(copyrightId ? { copyrightId } : {}),
        ...(albumId ? { albumId } : {}),
        ...(lrcUrl ? { lrcUrl } : {}),
        ...(mrcUrl ? { mrcUrl } : {}),
        ...(trcUrl ? { trcUrl } : {}),
      }
    }
  }
}

export const extractPlatformTrackRef = (musicInfo: TrackIdMusicInfoLike): PlatformTrackRef => {
  const ref = tryExtractPlatformTrackRef(musicInfo)
  if (!ref) {
    const source = musicInfo.meta?.source ?? '<missing>'
    throw new Error(`Unsupported or incomplete platform track reference for source "${String(source)}"`)
  }
  return ref
}
