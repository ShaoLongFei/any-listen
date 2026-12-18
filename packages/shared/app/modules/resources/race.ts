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

function mediaType(bytes: Uint8Array) {
  const tag = (offset: number, value: string) => [...value].every((char, i) => bytes[offset + i] === char.charCodeAt(0))
  if (tag(0, 'fLaC')) return 'flac'
  if (tag(0, 'OggS')) return 'ogg'
  if (tag(4, 'ftyp')) return 'm4a'
  if (tag(0, 'RIFF') && tag(8, 'WAVE')) return 'wav'
  if (tag(0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3'
}

export const parseIntervalSeconds = (interval?: string | null): number => {
  if (!interval || typeof interval !== 'string') return 0
  const parts = interval.trim().split(':').map((part) => Number(part))
  if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return 0
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return 0
}

/** Conservative minimum byte floor (~32 kbps, capped at 256 KiB) for songs >= 45s to reject 5s error/VIP stubs. */
export const minExpectedAudioBytes = (interval?: string | null): number => {
  const seconds = parseIntervalSeconds(interval)
  if (seconds < 45) return 0
  return Math.min(256 * 1024, Math.floor(seconds * 4000))
}

async function openMedia(url: string, signal: AbortSignal, fetcher = fetch, minBytes = 0) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Candidate requires a host media adapter')
  const response = await fetcher(url, { signal })
  const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const contentLength = Number(response.headers.get('content-length') ?? 0)
  if (
    response.status !== 200 ||
    !response.body ||
    (mime && !mime.startsWith('audio/') && !['application/octet-stream', 'application/ogg', 'video/mp4'].includes(mime)) ||
    (minBytes > 0 && Number.isFinite(contentLength) && contentLength > 0 && contentLength < minBytes)
  ) {
    await response.body?.cancel()
    throw new Error(
      minBytes > 0 && Number.isFinite(contentLength) && contentLength > 0 && contentLength < minBytes
        ? 'Audio response too short for track duration'
        : 'Invalid audio response'
    )
  }
  return response.body
}

// Retain the prefix for the cache writer and pull subsequent chunks only on demand.
async function validatedStream(body: RaceStream, signal: AbortSignal) {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  const prefix = new Uint8Array(12)
  let fileType: string | undefined
  let used = 0
  const abort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    while (used < prefix.length) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      if (!value.length) continue
      chunks.push(value)
      const count = Math.min(value.length, prefix.length - used)
      prefix.set(value.subarray(0, count), used)
      used += count
    }
    signal.throwIfAborted()
    fileType = mediaType(prefix.subarray(0, used))
    if (!fileType) throw new Error('Unrecognized media prefix')
  } catch (error) {
    signal.removeEventListener('abort', abort)
    abort()
    throw error
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const head = chunks.shift()
      if (head) { controller.enqueue(head); return }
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
    const { stream } = await validatedStream(await openMedia(url, controller.signal, options.fetch), controller.signal)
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
        const body = candidate.openCandidate
          ? await candidate.openCandidate(result, signal)
          : await openMedia(result.url, signal, fetch, options.minBytes ?? 0)
        if (signal.aborted) { void body.cancel().catch(() => {}); signal.throwIfAborted() }
        const { stream, fileType } = await validatedStream(body, signal)
        return { i, result, stream, fileType, firstByteMs: Date.now() - attemptStarted }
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
        timer = setTimeout(() => reject(new Error('Audio source deadline exceeded')), options.timeoutMs ?? 8_000)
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
