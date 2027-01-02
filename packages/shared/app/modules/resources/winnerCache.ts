import { createHash } from 'node:crypto'

import { QUALITYS } from '@koda/common/constants'
import { buildVirtualPublicPath } from '@koda/common/tools'
import { toSha256 } from '@koda/nodejs'

import { trackCacheStore } from '../cache/trackCacheStore'
import { isKnownPlaceholderAudioHash, SMALL_STUB_MAX_BYTES, type SharedCacheMeta } from '../proxyServer/cache'
import { proxyServerState } from '../proxyServer/state'
import { probeAudioFile, validateProbedAudio } from './audioProbe'
import type { RaceStream, TailRangePrefetch } from './race'

type WinnerMetadata = Record<string, unknown> & {
  source?: unknown
  quality?: unknown
  version?: unknown
  versionId?: unknown
  contentId?: unknown
  musicId?: unknown
  songId?: unknown
  id?: unknown
  trackKey?: unknown
  name?: unknown
  singer?: unknown
  ext?: unknown
  fileType?: unknown
  requestKey?: string
  refresh?: boolean
  minBytes?: number
  expectedSeconds?: number
  contentLength?: number
  acceptRanges?: string
  tailRange?: TailRangePrefetch
  signal?: AbortSignal
  throttle?: (bytes: number) => Promise<void>
  onBuffering?: (bytes: number) => void
}

const text = (value: unknown, fallback = '') => (value == null ? fallback : String(value))

/** Monotonic numeric rank for quality tiers: 128k < 192k < 320k < wav < flac < flac24bit < dolby < master. */
export const qualityRank = (quality?: string | null): number => {
  if (!quality) return -1
  return QUALITYS.indexOf(quality as Koda.Music.Quality)
}

/** Stable identity deliberately excludes signed URL query parameters. */
export const winnerCacheKey = (url: string, metadata: WinnerMetadata = {}) => {
  const content = text(metadata.contentId ?? metadata.musicId ?? metadata.songId ?? metadata.id)
  const version = text(metadata.version ?? metadata.versionId)
  const source = text(metadata.source, 'unknown')
  const quality = text(metadata.quality, 'default')
  const pathname = (() => { try { return new URL(url).pathname } catch { return url.split(/[?#]/, 1)[0] } })()
  const identity = content || `${pathname}|${text(metadata.ext ?? metadata.fileType, 'audio')}`
  let ext = text(metadata.ext ?? metadata.fileType).replace(/^\./, '').toLowerCase()
  if (!ext) ext = pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? 'audio'
  const hash = toSha256(JSON.stringify([identity, version, quality, source, metadata.candidateId]))
  // Recover request → actual quality/content using the atomically committed filename, not a second index.
  if (metadata.requestKey && /^\w{1,20}$/.test(quality)) return `${metadata.requestKey}.${quality}.${hash.slice(0, 32)}.${ext}`
  return `${hash}.${ext}`
}

export const preparationKey = (track: Koda.Music.MusicInfoOnline, quality?: string, sourceVersions?: string[]) =>
  toSha256(JSON.stringify([track.meta.source, track.meta.musicId || track.id, quality, track.meta.contentVersion ?? track.meta.version, track.meta.contentId, sourceVersions])).slice(0, 32)

export const recoveredWinner = (requestKey: string, minBytes = 0) => {
  const cache = proxyServerState.sharedCache
  for (const entry of cache.entries.values()) {
    if (entry.status !== 'complete' || !entry.key.startsWith(`${requestKey}.`)) continue
    if (minBytes > 0 && entry.bytesWritten < minBytes) {
      void cache.deleteEntry(entry.key).catch(() => {})
      continue
    }
    const [, quality] = entry.key.split('.')
    return {
      url: buildVirtualPublicPath(proxyServerState.proxyBaseUrl, entry.key),
      quality,
      completed: Promise.resolve(),
      isFromCache: true,
      isAvailable: () => cache.get(entry.key) === entry,
    }
  }
}

/**
 * Look up an already-completed higher-quality audio file for the same track.
 * Prevents downloading/caching a lower-quality copy when a higher-quality copy is already on disk.
 */
export const recoveredHigherTrackWinner = (trackKey: string, requestedQuality?: string, minBytes = 0) => {
  if (!trackKey) return undefined
  const minRank = qualityRank(requestedQuality)
  const cache = proxyServerState.sharedCache
  let best: { key: string; entry: (typeof cache.entries extends Map<string, infer V> ? V : never); quality: string; rank: number } | undefined
  for (const entry of cache.entries.values()) {
    if (entry.status !== 'complete') continue
    if (entry.meta?.trackKey !== trackKey) continue
    if (minBytes > 0 && entry.bytesWritten < minBytes) {
      void cache.deleteEntry(entry.key).catch(() => {})
      continue
    }
    const entryQuality = entry.meta?.quality || entry.key.split('.')[1] || ''
    const rank = qualityRank(entryQuality)
    if (rank <= minRank) continue
    if (!best || rank > best.rank) {
      best = { key: entry.key, entry, quality: entryQuality, rank }
    }
  }
  if (!best) return undefined
  const found = best
  return {
    url: buildVirtualPublicPath(proxyServerState.proxyBaseUrl, found.key),
    quality: found.quality,
    completed: Promise.resolve(),
    isFromCache: true,
    isAvailable: () => cache.get(found.key) === found.entry,
  }
}

/** Evict older lower-quality complete audio files for the same track once a higher-quality copy finishes. */
const evictLowerQualityAudio = async (trackKey: string, keepKey: string, wonQuality: string) => {
  const wonRank = qualityRank(wonQuality)
  if (!trackKey || wonRank < 0) return
  const cache = proxyServerState.sharedCache
  const toRemove: string[] = []
  for (const entry of cache.entries.values()) {
    if (entry.key === keepKey || entry.status !== 'complete') continue
    if (entry.meta?.trackKey !== trackKey) continue
    const entryQuality = entry.meta?.quality || entry.key.split('.')[1] || ''
    const rank = qualityRank(entryQuality)
    if (rank >= 0 && rank < wonRank) {
      toRemove.push(entry.key)
    }
  }
  for (const oldKey of toRemove) {
    // SharedDownloadCache.deleteEntry safely skips pinned entries currently being played.
    await cache.deleteEntry(oldKey).catch(() => {})
  }
}

const readChunks = async function* (stream: RaceStream, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  if ('getReader' in stream) {
    const reader = stream.getReader()
    const abort = () => { void reader.cancel(signal?.reason).catch(() => undefined) }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      while (true) {
        signal?.throwIfAborted()
        const chunk = await reader.read()
        if (chunk.done) break
        if (chunk.value?.byteLength) yield chunk.value
      }
    } finally {
      signal?.removeEventListener('abort', abort)
      await reader.cancel().catch(() => undefined)
    }
    return
  }
  for await (const chunk of stream as AsyncIterable<Uint8Array | Buffer>) {
    signal?.throwIfAborted()
    yield chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)
  }
}

/** Persist the winner stream once and expose a growing virtual media URL immediately. */
export const writeWinnerToCache = async (url: string, stream: RaceStream, metadata: WinnerMetadata = {}) => {
  const trackKey =
    text(metadata.trackKey) ||
    (metadata.source && (metadata.musicId || metadata.id) ? `${text(metadata.source)}:${text(metadata.musicId ?? metadata.id)}` : '')
  const wonQuality = text(metadata.quality)
  const isRefresh = Boolean(metadata.refresh)

  // Never cache a lower-quality copy if a strictly higher-quality copy of the same track is already complete on disk,
  // unless an explicit refresh was requested (e.g. recovering from a corrupted cached file).
  if (!isRefresh && trackKey && wonQuality) {
    const existingHigher = recoveredHigherTrackWinner(trackKey, wonQuality)
    if (existingHigher) {
      await ('cancel' in stream ? stream.cancel().catch(() => {}) : Promise.resolve())
      return existingHigher
    }
  }

  const key = winnerCacheKey(url, metadata)
  const cache = proxyServerState.sharedCache
  if (isRefresh) {
    const keysToInvalidate = new Set<string>([key])
    for (const entry of cache.entries.values()) {
      if (entry.status !== 'complete') continue
      if (
        (metadata.requestKey && entry.key.startsWith(`${metadata.requestKey}.`)) ||
        (trackKey && entry.meta?.trackKey === trackKey)
      ) {
        keysToInvalidate.add(entry.key)
      }
    }
    for (const staleKey of keysToInvalidate) {
      await cache.invalidateEntry(staleKey).catch(() => {})
    }
  }
  const cacheMeta: SharedCacheMeta | undefined =
    metadata.name || metadata.singer || metadata.source || metadata.quality || trackKey || metadata.id
      ? {
          trackKey: trackKey || undefined,
          musicId: text(metadata.id ?? metadata.musicId) || undefined,
          name: text(metadata.name) || undefined,
          singer: text(metadata.singer) || undefined,
          source: text(metadata.source) || undefined,
          quality: wonQuality || undefined,
          ext: key.split('.').pop(),
        }
      : undefined
  const declaredSize =
    typeof metadata.contentLength === 'number' && Number.isSafeInteger(metadata.contentLength) && metadata.contentLength > 0
      ? metadata.contentLength
      : undefined
  const acquired = await cache.beginWriter(key, declaredSize, 10, cacheMeta)
  if (acquired.writer && metadata.tailRange) {
    cache.attachTailRange(acquired.entry, metadata.tailRange.start, metadata.tailRange.end, metadata.tailRange.promise)
  }
  if (metadata.source && (metadata.id || metadata.musicId)) {
    trackCacheStore.recordAudio(
      {
        id: text(metadata.id ?? metadata.musicId),
        name: text(metadata.name),
        singer: text(metadata.singer),
        interval: null,
        meta: {
          source: text(metadata.source),
          musicId: text(metadata.musicId ?? metadata.id),
          albumName: '',
          qualitys: {},
        },
      } as Koda.Music.MusicInfoOnline,
      key,
      wonQuality || undefined
    )
  }
  const virtualUrl = buildVirtualPublicPath(proxyServerState.proxyBaseUrl, key)
  const isAvailable = () => cache.get(key) === acquired.entry
  if (!acquired.writer) {
    // This call only observes the existing item; do not leave a pinned reference.
    cache.release(acquired.entry)
    await ('cancel' in stream ? stream.cancel().catch(() => {}) : Promise.resolve())
    return { url: virtualUrl, quality: wonQuality || undefined, completed: acquired.completed, isAvailable }
  }
  const completed = (async () => {
    const smallHasher = createHash('sha256')
    let trackSmallHash = true
    try {
      for await (const chunk of readChunks(stream, metadata.signal)) {
        metadata.signal?.throwIfAborted()
        if (metadata.throttle) await metadata.throttle(chunk.byteLength)
        metadata.signal?.throwIfAborted()
        metadata.onBuffering?.(chunk.byteLength)
        if (trackSmallHash) {
          if (acquired.entry.bytesWritten + chunk.byteLength <= SMALL_STUB_MAX_BYTES) {
            smallHasher.update(chunk)
          } else {
            trackSmallHash = false
          }
        }
        await cache.append(acquired.entry, chunk)
      }
      metadata.signal?.throwIfAborted()
      if (metadata.minBytes && acquired.entry.bytesWritten < metadata.minBytes) {
        throw new Error('Audio stream shorter than expected track duration')
      }
      if (trackSmallHash && acquired.entry.bytesWritten > 0 && isKnownPlaceholderAudioHash(smallHasher.digest('hex'))) {
        throw new Error('Rejected placeholder error audio')
      }
      if ((metadata.expectedSeconds ?? 0) > 0 || metadata.name) {
        const probed = await probeAudioFile(acquired.entry.tempPath).catch(() => ({}))
        const rejection = validateProbedAudio(probed, {
          expectedSeconds: metadata.expectedSeconds,
          trackName: text(metadata.name),
          platform: text(metadata.source),
        })
        if (rejection) throw new Error(rejection)
      }
      await cache.complete(acquired.entry)
      // Clean up any older lower-quality copies of the same track now that this higher quality is safely stored.
      if (trackKey && wonQuality) {
        await evictLowerQualityAudio(trackKey, key, wonQuality)
      }
    } catch (error) {
      await cache.fail(acquired.entry)
      throw error
    } finally {
      cache.release(acquired.entry)
    }
  })()
  return { url: virtualUrl, quality: wonQuality || undefined, completed, isAvailable }
}
