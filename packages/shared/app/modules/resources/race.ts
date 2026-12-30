import { detectAudioType, getId3v2Size, probeAudioBuffer, validateProbedAudio } from './audioProbe'

export type RaceStream = ReadableStream<Uint8Array>
export interface RaceCandidate<T> {
  id: string
  run: (signal: AbortSignal) => Promise<T>
  openCandidate?: (result: T, signal: AbortSignal) => Promise<RaceStream>
  cancel?: () => void
  /** Optional hedge delay in ms before launching this candidate (wakes early if all immediate candidates fail). */
  delayMs?: number
  /** Optional metadata forwarded to prepare/onAttempt (e.g. candidate-specific quality tier). */
  meta?: Record<string, unknown>
}

export interface AudioFloorOptions {
  platform?: string | null
  quality?: string | null
}

export const parseIntervalSeconds = (interval?: string | null): number => {
  if (!interval || typeof interval !== 'string') return 0
  const parts = interval.trim().split(':').map((part) => Number(part))
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return 0
}

/**
 * Per-platform minimum effective bytes/sec floor for tracks >= 45s.
 * Derived from production cache audit to reject 30s/45s/60s/120s VIP trial clips
 * without false-positiving legitimate 64kbps NetEase podcasts or 96kbps Migu live cuts.
 */
const PLATFORM_MIN_BYTES_PER_SEC: Record<string, number> = {
  tx: 10_000, // 80 kbps effective: rejects 60s (938KB) and 120s (1.88MB) QQ VIP previews
  kg: 9_500, // 76 kbps effective
  kw: 9_500, // 76 kbps effective (lowest legit kw track observed: 10,445 B/s)
  mg: 8_500, // 68 kbps effective: rejects 38–42s Migu previews while allowing 96k AAC live cuts
  wy: 6_500, // 52 kbps effective: safely below 64 kbps podcasts (8,000 B/s)
}
const DEFAULT_MIN_BYTES_PER_SEC = 6_500

export const minExpectedAudioBytes = (interval?: string | null, options?: AudioFloorOptions): number => {
  const seconds = parseIntervalSeconds(interval)
  if (seconds < 45) return 0
  const platform = (options?.platform ?? '').toLowerCase()
  const bytesPerSec = PLATFORM_MIN_BYTES_PER_SEC[platform] ?? DEFAULT_MIN_BYTES_PER_SEC
  return Math.floor(seconds * bytesPerSec)
}

async function openMedia(url: string, signal: AbortSignal, fetcher = fetch, minBytes = 0) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Candidate requires a host media adapter')
  const response = await fetcher(url, { signal })
  const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const contentEncoding = (response.headers.get('content-encoding') ?? '').trim().toLowerCase()
  const rawLength = Number(response.headers.get('content-length') ?? 0)
  const validLength =
    (!contentEncoding || contentEncoding === 'identity') &&
    Number.isSafeInteger(rawLength) &&
    rawLength > 0
      ? rawLength
      : undefined
  const acceptRanges = (response.headers.get('accept-ranges') ?? '').trim().toLowerCase() || undefined
  if (
    response.status !== 200 ||
    !response.body ||
    (mime && !mime.startsWith('audio/') && !['application/octet-stream', 'application/ogg', 'video/mp4'].includes(mime)) ||
    (minBytes > 0 && validLength !== undefined && validLength < minBytes)
  ) {
    await response.body?.cancel()
    throw new Error(
      minBytes > 0 && validLength !== undefined && validLength < minBytes
        ? 'Audio response too short for track duration'
        : 'Invalid audio response'
    )
  }
  return {
    body: response.body,
    contentLength: validLength,
    acceptRanges,
  }
}

const MAX_PREFIX_PROBE_BYTES = 64 * 1024

interface PrefixProbeOptions {
  contentLength?: number
  expectedSeconds?: number
  trackName?: string
  platform?: string
}

const concatBytes = (chunks: Uint8Array[], total: number): Uint8Array => {
  if (chunks.length === 1) return chunks[0]
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

const desiredProbeBytes = (buf: Uint8Array, fileType: string, expectedSeconds: number): number => {
  if (fileType === 'flac') return expectedSeconds >= 60 ? 42 : 12
  if (fileType === 'wav') return expectedSeconds >= 60 ? 44 : 12
  if (fileType === 'mp3') {
    const id3End = getId3v2Size(buf)
    return Math.min(MAX_PREFIX_PROBE_BYTES, id3End + 2048)
  }
  if (fileType === 'm4a') {
    // Only buffer ahead if moov appears immediately after ftyp (faststart).
    // Tail-moov M4As are verified post-download without adding streaming start latency.
    if (buf.length < 16) return 16
    const ftypSize = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0
    if (ftypSize < 8 || ftypSize + 8 > MAX_PREFIX_PROBE_BYTES) return 12
    if (buf.length < ftypSize + 8) return ftypSize + 8
    const isMoov =
      buf[ftypSize + 4] === 0x6d &&
      buf[ftypSize + 5] === 0x6f &&
      buf[ftypSize + 6] === 0x6f &&
      buf[ftypSize + 7] === 0x76
    if (!isMoov) return 12
    const moovSize =
      ((buf[ftypSize] << 24) | (buf[ftypSize + 1] << 16) | (buf[ftypSize + 2] << 8) | buf[ftypSize + 3]) >>> 0
    return Math.min(MAX_PREFIX_PROBE_BYTES, ftypSize + moovSize)
  }
  return 12
}

// Retain the prefix for the cache writer and pull subsequent chunks only on demand.
async function validatedStream(body: RaceStream, signal: AbortSignal, probeOpts?: PrefixProbeOptions) {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let buffered = 0
  let fileType: string | undefined
  let streamEnded = false
  const expectedSeconds = probeOpts?.expectedSeconds ?? 0
  const shouldProbe = Boolean(probeOpts && (expectedSeconds >= 60 || probeOpts.trackName))
  const abort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (buffered < 12) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) { streamEnded = true; break }
      if (!value.length) continue
      chunks.push(value)
      buffered += value.length
    }
    signal.throwIfAborted()
    let snapshot = concatBytes(chunks, buffered)
    fileType = detectAudioType(snapshot)
    if (!fileType) throw new Error('Unrecognized media prefix')

    if (shouldProbe && !streamEnded) {
      while (buffered < MAX_PREFIX_PROBE_BYTES) {
        const target = desiredProbeBytes(snapshot, fileType, expectedSeconds)
        if (buffered >= target) break
        signal.throwIfAborted()
        const { value, done } = await reader.read()
        if (done) { streamEnded = true; break }
        if (!value.length) continue
        chunks.push(value)
        buffered += value.length
        snapshot = concatBytes(chunks, buffered)
      }
      signal.throwIfAborted()
    }

    if (shouldProbe) {
      const probed = probeAudioBuffer(snapshot, probeOpts?.contentLength)
      const rejection = validateProbedAudio(probed, {
        expectedSeconds: probeOpts?.expectedSeconds,
        trackName: probeOpts?.trackName,
        platform: probeOpts?.platform,
      })
      if (rejection) throw new Error(rejection)
    }
  } catch (error) {
    signal.removeEventListener('abort', abort)
    abort()
    throw error
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const head = chunks.shift()
      if (head) { controller.enqueue(head); return }
      if (streamEnded) {
        signal.removeEventListener('abort', abort)
        controller.close()
        return
      }
      try {
        const next = await reader.read()
        if (!next.done) { controller.enqueue(next.value); return }
        signal.removeEventListener('abort', abort)
        controller.close()
      } catch (error) {
        signal.removeEventListener('abort', abort)
        controller.error(error)
      }
    },
    cancel(reason) {
      signal.removeEventListener('abort', abort)
      return reader.cancel(reason)
    },
  })
  return { stream, fileType }
}

export async function validateMediaUrl(url: string, options: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 4000)
  try {
    const { body } = await openMedia(url, controller.signal, options.fetch)
    const { stream } = await validatedStream(body, controller.signal)
    await stream.cancel()
    return true
  } catch { return false } finally { clearTimeout(timer); controller.abort() }
}

export type RaceAttempt = {
  candidateId: string
  stage: 'request' | 'first-byte' | 'success' | 'failure' | 'interrupted' | 'canceled'
  firstByteMs?: number
  meta?: Record<string, unknown>
}

export async function raceMusicUrls<T extends { url: string }>(candidates: RaceCandidate<T>[], options: {
  onAttempt?: (event: RaceAttempt) => void
  limit?: number
  timeoutMs?: number
  minBytes?: number
  expectedSeconds?: number
  trackName?: string
  platform?: string
  prepare: (result: T, stream: RaceStream, metadata: Record<string, unknown>) => Promise<T>
  signal?: AbortSignal
}): Promise<T> {
  const pool = candidates.slice(0, Math.min(10, Math.max(1, options.limit ?? 8)))
  if (!pool.length) throw new Error('No eligible audio source')
  const controllers = pool.map(() => new AbortController())
  const launched = new Set<number>()
  let winner = -1
  let settled = false
  let rejectRace: ((reason: unknown) => void) | undefined
  options.signal?.throwIfAborted()
  const started = Date.now()
  const finished = new Set<number>()
  const report = (i: number, stage: RaceAttempt['stage'], firstByteMs?: number) => {
    if (finished.has(i)) return
    if (stage !== 'request' && stage !== 'first-byte') finished.add(i)
    options.onAttempt?.({ candidateId: pool[i].id, stage, firstByteMs, meta: pool[i].meta })
  }
  const wakeDelayed: Array<() => void> = []
  const wakeAllDelayed = () => {
    while (wakeDelayed.length) wakeDelayed.pop()?.()
  }
  const immediateCount = pool.filter((c) => !(c.delayMs && c.delayMs > 0)).length
  let immediateFailed = 0

  const stop = (i: number, reason: 'failure' | 'canceled' = 'canceled') => {
    // Unlaunched delayed hedge candidates should exit silently without recording request/cancel noise.
    if (launched.has(i)) report(i, reason)
    if (controllers[i].signal.aborted) return
    controllers[i].abort()
    pool[i].cancel?.()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let retainAbortListener = false
  const handleAbort = () => {
    const reason = options.signal?.reason ?? new DOMException('Aborted', 'AbortError')
    wakeAllDelayed()
    controllers.forEach((_, i) => stop(i))
    if (!settled) rejectRace?.(reason)
  }
  const waitDelay = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return }
      let done = false
      const finish = (err?: unknown) => {
        if (done) return
        done = true
        clearTimeout(t)
        signal.removeEventListener('abort', onAbort)
        if (err !== undefined) reject(err)
        else resolve()
      }
      const onAbort = () => finish(signal.reason)
      const t = setTimeout(() => finish(), ms)
      signal.addEventListener('abort', onAbort, { once: true })
      wakeDelayed.push(() => finish())
    })
  try {
    options.signal?.addEventListener('abort', handleAbort, { once: true })
    const attempts = pool.map(async (candidate, i) => {
      const signal = controllers[i].signal
      if (candidate.delayMs && candidate.delayMs > 0) {
        await waitDelay(candidate.delayMs, signal)
        signal.throwIfAborted()
      }
      launched.add(i)
      report(i, 'request')
      const attemptStarted = Date.now()
      try {
        const result = await candidate.run(signal)
        signal.throwIfAborted()
        let body: RaceStream
        let contentLength: number | undefined
        let acceptRanges: string | undefined
        if (candidate.openCandidate) {
          body = await candidate.openCandidate(result, signal)
        } else {
          const opened = await openMedia(result.url, signal, fetch, options.minBytes ?? 0)
          body = opened.body
          contentLength = opened.contentLength
          acceptRanges = opened.acceptRanges
        }
        if (signal.aborted) { void body.cancel().catch(() => {}); signal.throwIfAborted() }
        const { stream, fileType } = await validatedStream(body, signal, {
          contentLength,
          expectedSeconds: options.expectedSeconds,
          trackName: options.trackName,
          platform: options.platform,
        })
        return { i, result, stream, fileType, contentLength, acceptRanges, firstByteMs: Date.now() - attemptStarted }
      } catch (error) {
        report(i, signal.aborted ? 'canceled' : 'failure')
        if (!(candidate.delayMs && candidate.delayMs > 0)) {
          immediateFailed++
          if (immediateFailed >= immediateCount) wakeAllDelayed()
        }
        throw error
      }
    })
    const first = await Promise.race([
      Promise.any(attempts),
      new Promise<never>((_, reject) => {
        rejectRace = reject
        timer = setTimeout(() => reject(new Error('Audio source deadline exceeded')), options.timeoutMs ?? 10_000)
      }),
    ])
    settled = true
    clearTimeout(timer)
    winner = first.i
    report(winner, 'first-byte', first.firstByteMs)
    controllers.forEach((_, i) => { if (i !== winner) stop(i) })
    wakeAllDelayed()
    const prepared = await options.prepare(first.result, first.stream, {
      candidateId: pool[winner].id,
      fileType: first.fileType,
      ...(first.contentLength !== undefined ? { contentLength: first.contentLength } : {}),
      ...(first.acceptRanges !== undefined ? { acceptRanges: first.acceptRanges } : {}),
      ...(pool[winner].meta ?? {}),
    })
    const completed = (prepared as T & { completed?: Promise<unknown> }).completed
    if (completed) {
      void completed.then(() => report(winner, 'success', first.firstByteMs), () => report(winner, 'interrupted', first.firstByteMs))
    } else report(winner, 'success', first.firstByteMs)
    if (completed && options.signal) {
      retainAbortListener = true
      void completed.finally(() => options.signal?.removeEventListener('abort', handleAbort)).catch(() => {})
    }
    return prepared
  } catch (error) {
    settled = true
    controllers.forEach((_, i) => stop(i, options.signal?.aborted ? 'canceled' : 'failure'))
    throw error
  } finally {
    if (!retainAbortListener) options.signal?.removeEventListener('abort', handleAbort)
    clearTimeout(timer)
  }
}
