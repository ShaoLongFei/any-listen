import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'
import { detectAudioType, detectTailMoovRange, getId3v2Size, probeAudioBuffer, probeMoovFromTailSlice, validateProbedAudio } from './audioProbe'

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
const PLATFORM_MIN_BYTES_PER_SEC: Record<string, number> = CONTRACT_CONSTANTS.audioValidation.platformMinBytesPerSec
const DEFAULT_MIN_BYTES_PER_SEC = CONTRACT_CONSTANTS.audioValidation.defaultMinBytesPerSec
const ALLOWED_EXACT_MIMES: ReadonlySet<string> = new Set(CONTRACT_CONSTANTS.audioValidation.allowedExactMimes)

export const isAllowedMime = (rawContentType?: string | null): boolean => {
  const mime = (rawContentType ?? '').split(';')[0].trim().toLowerCase()
  if (!mime) return true
  return mime.startsWith('audio/') || ALLOWED_EXACT_MIMES.has(mime)
}

export const minExpectedAudioBytes = (interval?: string | null, options?: AudioFloorOptions): number => {
  const seconds = parseIntervalSeconds(interval)
  if (seconds < CONTRACT_CONSTANTS.audioValidation.minTrackDurationSec) return 0
  const platform = (options?.platform ?? '').toLowerCase()
  const bytesPerSec = PLATFORM_MIN_BYTES_PER_SEC[platform] ?? DEFAULT_MIN_BYTES_PER_SEC
  return Math.floor(seconds * bytesPerSec)
}

async function openMedia(url: string, signal: AbortSignal, fetcher = fetch, minBytes = 0) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Candidate requires a host media adapter')
  const response = await fetcher(url, { signal })
  const rawContentType = response.headers.get('content-type')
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
    !isAllowedMime(rawContentType) ||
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
const TAIL_MOOV_MAX_BYTES: number = CONTRACT_CONSTANTS.audioValidation.maxTailMoovBytes
const TAIL_MOOV_PROBE_WAIT_MS = 1_500
const TAIL_MOOV_FETCH_TIMEOUT_MS = 4_000

export interface TailRangePrefetch {
  start: number
  end: number
  promise: Promise<Uint8Array | null>
}

interface PrefixProbeOptions {
  url?: string
  contentLength?: number
  acceptRanges?: string
  expectedSeconds?: number
  trackName?: string
  platform?: string
  fetcher?: typeof fetch
}

const fetchTailMoovRange = async (
  url: string,
  start: number,
  end: number,
  signal: AbortSignal,
  fetcher = fetch
): Promise<Uint8Array | null> => {
  const expectedLen = end - start + 1
  if (expectedLen <= 0 || expectedLen > TAIL_MOOV_MAX_BYTES) return null
  const ctrl = new AbortController()
  const onOuterAbort = () => ctrl.abort(signal.reason)
  signal.addEventListener('abort', onOuterAbort, { once: true })
  const timer = setTimeout(() => ctrl.abort(new Error('Tail range timeout')), TAIL_MOOV_FETCH_TIMEOUT_MS)
  try {
    const resp = await fetcher(url, {
      headers: { Range: `bytes=${start}-${end}` },
      signal: ctrl.signal,
    })
    if (resp.status !== 206 || !resp.body) {
      await resp.body?.cancel().catch(() => {})
      return null
    }
    const contentRange = resp.headers.get('content-range') ?? ''
    if (contentRange && !contentRange.startsWith(`bytes ${start}-`)) {
      await resp.body.cancel().catch(() => {})
      return null
    }
    const chunks: Uint8Array[] = []
    let total = 0
    const reader = resp.body.getReader()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (!value?.byteLength) continue
        total += value.byteLength
        if (total > expectedLen + 64) {
          await reader.cancel().catch(() => {})
          return null
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    if (total !== expectedLen) return null
    return concatBytes(chunks, total)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onOuterAbort)
  }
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
    // Walk leading MP4 boxes so we can read either faststart `moov` or the `mdat` header
    // (to compute exact tail-moov offset for parallel Range prefetch).
    let pos = 0
    for (let steps = 0; steps < 8; steps++) {
      if (buf.length < pos + 8) return Math.min(MAX_PREFIX_PROBE_BYTES, pos + 16)
      const rawSize = ((buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]) >>> 0
      const b0 = buf[pos + 4], b1 = buf[pos + 5], b2 = buf[pos + 6], b3 = buf[pos + 7]
      const isMoov = b0 === 0x6d && b1 === 0x6f && b2 === 0x6f && b3 === 0x76
      const isMdat = b0 === 0x6d && b1 === 0x64 && b2 === 0x61 && b3 === 0x74
      if (rawSize === 1 && buf.length < pos + 16) {
        return Math.min(MAX_PREFIX_PROBE_BYTES, pos + 16)
      }
      if (isMoov) {
        return rawSize >= 8 ? Math.min(MAX_PREFIX_PROBE_BYTES, pos + rawSize) : 12
      }
      if (isMdat) {
        // We already have the mdat header (8 or 16 bytes) needed to compute exact mdatEnd.
        return buf.length
      }
      if (rawSize < 8 || pos + rawSize > MAX_PREFIX_PROBE_BYTES) return buf.length
      if (buf.length < pos + rawSize + 16) {
        return Math.min(MAX_PREFIX_PROBE_BYTES, pos + rawSize + 16)
      }
      pos += rawSize
    }
    return buf.length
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
  const shouldInspectM4aTail = Boolean(
    probeOpts?.url &&
    probeOpts.contentLength &&
    probeOpts.acceptRanges !== 'none'
  )
  let tailRange: TailRangePrefetch | undefined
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

    if ((shouldProbe || (fileType === 'm4a' && shouldInspectM4aTail)) && !streamEnded) {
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

    // For tail-moov M4A with known Content-Length, fetch the tail moov in parallel via Range
    // while keeping the primary head stream open from byte 0.
    if (fileType === 'm4a' && shouldInspectM4aTail && probeOpts?.url && probeOpts.contentLength) {
      const tailSpec = detectTailMoovRange(snapshot, probeOpts.contentLength, TAIL_MOOV_MAX_BYTES)
      if (tailSpec) {
        const promise = fetchTailMoovRange(
          probeOpts.url,
          tailSpec.start,
          tailSpec.end,
          signal,
          probeOpts.fetcher ?? fetch
        )
        tailRange = { start: tailSpec.start, end: tailSpec.end, promise }
        if (shouldProbe) {
          let waitTimer: ReturnType<typeof setTimeout> | undefined
          const tailData = await Promise.race([
            promise,
            new Promise<undefined>((resolve) => {
              waitTimer = setTimeout(() => resolve(undefined), TAIL_MOOV_PROBE_WAIT_MS)
            }),
          ]).finally(() => {
            if (waitTimer) clearTimeout(waitTimer)
          })
          signal.throwIfAborted()
          if (tailData) {
            const tailProbed = probeMoovFromTailSlice(tailData)
            const rejection = validateProbedAudio(tailProbed, {
              expectedSeconds: probeOpts?.expectedSeconds,
              trackName: probeOpts?.trackName,
              platform: probeOpts?.platform,
            })
            if (rejection) throw new Error(rejection)
          }
        }
      }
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
  return { stream, fileType, tailRange }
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

const PREVIEW_REJECTION_RE =
  /preview|fragment|trial clip|anti-hotlink|placeholder|shorter than expected|too short for track duration/i

const isPreviewRejectionError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return message.length > 0 && PREVIEW_REJECTION_RE.test(message)
}

export type RaceAttempt = {
  candidateId: string
  stage: 'request' | 'first-byte' | 'success' | 'failure' | 'interrupted' | 'canceled'
  firstByteMs?: number
  previewIntercepted?: boolean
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
  const report = (i: number, stage: RaceAttempt['stage'], firstByteMs?: number, previewIntercepted?: boolean) => {
    if (finished.has(i)) return
    if (stage !== 'request' && stage !== 'first-byte') finished.add(i)
    options.onAttempt?.({
      candidateId: pool[i].id,
      stage,
      firstByteMs,
      ...(previewIntercepted ? { previewIntercepted: true } : {}),
      meta: pool[i].meta,
    })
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
        const { stream, fileType, tailRange } = await validatedStream(body, signal, {
          url: candidate.openCandidate ? undefined : result.url,
          contentLength,
          acceptRanges,
          expectedSeconds: options.expectedSeconds,
          trackName: options.trackName,
          platform: options.platform,
        })
        return { i, result, stream, fileType, contentLength, acceptRanges, tailRange, firstByteMs: Date.now() - attemptStarted }
      } catch (error) {
        const previewIntercepted = !signal.aborted && isPreviewRejectionError(error)
        report(i, signal.aborted ? 'canceled' : 'failure', undefined, previewIntercepted)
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
      ...(first.tailRange !== undefined ? { tailRange: first.tailRange } : {}),
      ...(pool[winner].meta ?? {}),
    })
    const completed = (prepared as T & { completed?: Promise<unknown> }).completed
    if (completed) {
      void completed.then(
        () => report(winner, 'success', first.firstByteMs),
        (err) => report(winner, 'interrupted', first.firstByteMs, isPreviewRejectionError(err))
      )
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
