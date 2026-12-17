import { createHash } from 'node:crypto'

import { buildVirtualPublicPath } from '@any-listen/common/tools'
import { toSha256 } from '@any-listen/nodejs'

import { trackCacheStore } from '../cache/trackCacheStore'
import { isKnownPlaceholderAudioHash, type SharedCacheMeta } from '../proxyServer/cache'
import { proxyServerState } from '../proxyServer/state'
import type { RaceStream } from './race'

type WinnerMetadata = Record<string, unknown> & {
  source?: unknown
  quality?: unknown
  version?: unknown
  versionId?: unknown
  contentId?: unknown
  musicId?: unknown
  songId?: unknown
  id?: unknown
  name?: unknown
  singer?: unknown
  ext?: unknown
  fileType?: unknown
  requestKey?: string
  minBytes?: number
  signal?: AbortSignal
  throttle?: (bytes: number) => Promise<void>
  onBuffering?: (bytes: number) => void
}

const text = (value: unknown, fallback = '') => value == null ? fallback : String(value)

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

export const preparationKey = (track: AnyListen.Music.MusicInfoOnline, quality?: string, sourceVersions?: string[]) =>
  toSha256(JSON.stringify([track.meta.source, track.meta.musicId || track.id, quality, track.meta.contentVersion ?? track.meta.version, track.meta.contentId, sourceVersions])).slice(0, 32)

export const recoveredWinner = (requestKey: string) => {
  const cache = proxyServerState.sharedCache
  for (const entry of cache.entries.values()) {
    if (entry.status !== 'complete' || !entry.key.startsWith(`${requestKey}.`)) continue
    const [, quality] = entry.key.split('.')
    return { url: buildVirtualPublicPath(proxyServerState.proxyBaseUrl, entry.key), quality, completed: Promise.resolve(),
      isFromCache: true, isAvailable: () => cache.get(entry.key) === entry }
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
  const key = winnerCacheKey(url, metadata)
  const cache = proxyServerState.sharedCache
  const cacheMeta: SharedCacheMeta | undefined =
    metadata.name || metadata.singer || metadata.source || metadata.quality || metadata.trackKey || metadata.id
      ? {
          trackKey: text(metadata.trackKey) || (metadata.source && (metadata.musicId || metadata.id) ? `${text(metadata.source)}:${text(metadata.musicId ?? metadata.id)}` : undefined),
          musicId: text(metadata.id ?? metadata.musicId) || undefined,
          name: text(metadata.name) || undefined,
          singer: text(metadata.singer) || undefined,
          source: text(metadata.source) || undefined,
          quality: text(metadata.quality) || undefined,
          ext: key.split('.').pop(),
        }
      : undefined
  const acquired = await cache.beginWriter(key, undefined, 10, cacheMeta)
  if (metadata.source && (metadata.id || metadata.musicId)) {
    trackCacheStore.recordAudio(
      {
        id: text(metadata.id ?? metadata.musicId),
        name: text(metadata.name),
        singer: text(metadata.singer),
        interval: null,
        isLocal: false,
        meta: {
          source: text(metadata.source),
          musicId: text(metadata.musicId ?? metadata.id),
          albumName: '',
          qualitys: {},
        },
      } as AnyListen.Music.MusicInfoOnline,
      key,
      text(metadata.quality) || undefined
    )
  }
  const virtualUrl = buildVirtualPublicPath(proxyServerState.proxyBaseUrl, key)
  const isAvailable = () => cache.get(key) === acquired.entry
  if (!acquired.writer) {
    // This call only observes the existing item; do not leave a pinned reference.
    cache.release(acquired.entry)
    await stream.cancel().catch(() => {})
    return { url: virtualUrl, completed: acquired.completed, isAvailable }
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
          if (acquired.entry.bytesWritten + chunk.byteLength <= 150 * 1024) {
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
      await cache.complete(acquired.entry)
    } catch (error) {
      await cache.fail(acquired.entry)
      throw error
    } finally {
      cache.release(acquired.entry)
    }
  })()
  return { url: virtualUrl, completed, isAvailable }
}
