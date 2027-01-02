import http, { type IncomingHttpHeaders, type IncomingMessage } from 'node:http'
import https from 'node:https'
import path from 'node:path'
import type { Readable } from 'node:stream'

import { MEDIA_FILE_TYPES, PIC_FILE_TYPES } from '@koda/common/constants'
import { getCoverCdnHeaders } from '@koda/common/coverUrl'
import {
  assertSafeProxyUrl,
  createPinnedLookup,
  DEFAULT_MAX_SSRF_URL_LENGTH,
  defaultDnsResolver,
  isBlockedHostname,
  isBlockedIp,
  isPrivateOrLocalClientIp,
  SsrfBlockedError,
  type DnsResolver,
  type ResolvedAddress,
  type SsrfGuardOptions,
  type ValidatedProxyTarget,
} from '@koda/nodejs/ssrf'
import type Koa from 'koa'

export {
  assertSafeProxyUrl,
  defaultDnsResolver,
  isBlockedHostname,
  isBlockedIp,
  isPrivateOrLocalClientIp,
  SsrfBlockedError,
  type DnsResolver,
  type ResolvedAddress,
  type SsrfGuardOptions,
  type ValidatedProxyTarget,
}

const DEFAULT_MAX_URL_LENGTH = DEFAULT_MAX_SSRF_URL_LENGTH
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_TIMEOUT_MS = 15_000
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])

export interface SafeProxyHopResponse {
  statusCode: number
  headers: IncomingHttpHeaders
  body: Readable
  destroy: () => void
}

export type SafeProxyTransport = (
  target: ValidatedProxyTarget,
  headers: Record<string, string | string[]>,
  options: { timeoutMs: number; signal?: AbortSignal }
) => Promise<SafeProxyHopResponse>

export const defaultSafeProxyTransport: SafeProxyTransport = (target, headers, options) => {
  return new Promise<SafeProxyHopResponse>((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:'
    const client = isHttps ? https : http
    const lookup = createPinnedLookup(target.addresses)

    const requestOptions: http.RequestOptions & https.RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.hostname,
      port: target.url.port ? Number(target.url.port) : isHttps ? 443 : 80,
      path: `${target.url.pathname}${target.url.search}`,
      method: 'GET',
      headers: {
        ...headers,
        host: target.url.host,
      },
      lookup,
      timeout: options.timeoutMs,
      signal: options.signal,
      ...(isHttps ? { servername: target.hostname } : {}),
    }

    const req = client.request(requestOptions, (res: IncomingMessage) => {
      resolve({
        statusCode: res.statusCode ?? 0,
        headers: res.headers,
        body: res,
        destroy: () => {
          res.destroy()
          req.destroy()
        },
      })
    })

    req.on('timeout', () => {
      req.destroy(new Error(`Upstream proxy request timed out after ${options.timeoutMs}ms`))
    })

    req.on('error', (err) => {
      reject(err)
    })

    req.end()
  })
}

export interface SafeProxyFetchOptions extends SsrfGuardOptions {
  headers?: Record<string, string | string[]>
  maxRedirects?: number
  timeoutMs?: number
  signal?: AbortSignal
  transport?: SafeProxyTransport
  /** Optional hook invoked after SSRF validation on every hop, before connecting. */
  onValidatedTarget?: (target: ValidatedProxyTarget, hop: number) => void
}

export interface SafeProxyFetchResult {
  statusCode: number
  headers: IncomingHttpHeaders
  body: Readable
  finalUrl: string
  redirectChain: string[]
}

export const fetchSafeProxyStream = async (
  rawUrl: string,
  options: SafeProxyFetchOptions = {}
): Promise<SafeProxyFetchResult> => {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const transport = options.transport ?? defaultSafeProxyTransport
  const baseHeaders = options.headers ?? {}

  let currentUrl = rawUrl
  const redirectChain: string[] = []

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await assertSafeProxyUrl(currentUrl, {
      dnsResolver: options.dnsResolver,
      maxUrlLength: options.maxUrlLength,
    })
    options.onValidatedTarget?.(validated, hop)
    redirectChain.push(validated.url.href)

    const hopHeaders = buildUpstreamHeadersForTarget(baseHeaders, validated.url.href, false)
    const hopResponse = await transport(validated, hopHeaders, {
      timeoutMs,
      signal: options.signal,
    })

    if (REDIRECT_STATUS_CODES.has(hopResponse.statusCode) && hopResponse.headers.location) {
      const locationHeader = hopResponse.headers.location
      const rawLocation = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader
      hopResponse.destroy()

      if (hop >= maxRedirects) {
        throw new SsrfBlockedError(`Too many redirects (max ${maxRedirects})`, 'SSRF_TOO_MANY_REDIRECTS')
      }

      if (!rawLocation) {
        throw new SsrfBlockedError('Empty redirect location header', 'SSRF_INVALID_REDIRECT')
      }

      let nextUrl: URL
      try {
        nextUrl = new URL(rawLocation, validated.url)
      } catch {
        throw new SsrfBlockedError('Malformed redirect location header', 'SSRF_INVALID_REDIRECT')
      }

      currentUrl = nextUrl.href
      continue
    }

    return {
      statusCode: hopResponse.statusCode,
      headers: hopResponse.headers,
      body: hopResponse.body,
      finalUrl: validated.url.href,
      redirectChain,
    }
  }

  throw new SsrfBlockedError(`Too many redirects (max ${maxRedirects})`, 'SSRF_TOO_MANY_REDIRECTS')
}

export interface ProxyConcurrencyLimiterOptions {
  maxConcurrent?: number
  retryAfterSeconds?: number
}

export class ProxyConcurrencyLimiter {
  readonly maxConcurrent: number
  readonly retryAfterSeconds: number
  private active = 0

  constructor(options: ProxyConcurrencyLimiterOptions = {}) {
    const configuredMax = options.maxConcurrent ?? 32
    this.maxConcurrent = Number.isFinite(configuredMax) && configuredMax >= 1 ? Math.floor(configuredMax) : 32
    const configuredRetry = options.retryAfterSeconds ?? 5
    this.retryAfterSeconds = Number.isFinite(configuredRetry) && configuredRetry >= 1 ? Math.floor(configuredRetry) : 5
  }

  get activeCount(): number {
    return this.active
  }

  acquire(): (() => void) | null {
    if (this.active >= this.maxConcurrent) {
      return null
    }
    this.active += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.active = Math.max(0, this.active - 1)
    }
  }
}

export const attachStreamRelease = (
  stream: Readable,
  res: http.ServerResponse,
  release: () => void
): void => {
  let done = false
  const cleanup = () => {
    if (done) return
    done = true
    stream.off('close', cleanup)
    stream.off('end', cleanup)
    stream.off('error', cleanup)
    res.off('close', onResponseClose)
    res.off('finish', cleanup)
    res.off('error', cleanup)
    release()
  }

  const onResponseClose = () => {
    cleanup()
    if (!res.writableEnded && !stream.destroyed) {
      queueMicrotask(() => {
        if (!res.writableEnded && !stream.destroyed) {
          stream.destroy()
        }
      })
    }
  }

  if (stream.destroyed || stream.readableEnded || res.destroyed || res.writableEnded) {
    cleanup()
    return
  }

  stream.once('close', cleanup)
  stream.once('end', cleanup)
  stream.once('error', cleanup)
  res.once('close', onResponseClose)
  res.once('finish', cleanup)
  res.once('error', cleanup)
}

const ALLOWED_PROXY_EXTS = new Set<string>([...MEDIA_FILE_TYPES, ...PIC_FILE_TYPES].map((ext) => `.${ext}`))
const PIC_PROXY_EXTS = new Set<string>(PIC_FILE_TYPES.map((ext) => `.${ext}`))
const RETRYABLE_UPSTREAM_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504])
const DEFAULT_IMAGE_RETRY_DELAYS_MS = [200, 500] as const
const SAFE_CDN_RESIZE_SUFFIX_RE = /^[a-z0-9_-]+(?:\.[a-z0-9]+)?$/i

/**
 * Extracts the effective file extension from a proxy target URL pathname, safely handling
 * CDN image resize suffixes such as Bilibili's `cover.jpg@500w_500h` or `cover.jpg@500w_500h.avif`.
 * Returns `null` when an `@` suffix is malformed or wraps a disallowed extension (fail-closed).
 */
const extractEffectiveProxyExtension = (pathname: string): string | null => {
  const base = path.posix.basename(pathname)
  const atIndex = base.indexOf('@')
  if (atIndex === -1) {
    return path.extname(pathname).toLowerCase()
  }

  const beforeAt = base.slice(0, atIndex)
  const afterAt = base.slice(atIndex + 1)
  if (!beforeAt || !afterAt || !SAFE_CDN_RESIZE_SUFFIX_RE.test(afterAt)) {
    return null
  }

  const beforeExt = path.extname(beforeAt).toLowerCase()
  const afterExt = path.extname(afterAt).toLowerCase()
  if (beforeExt && !PIC_PROXY_EXTS.has(beforeExt)) {
    return null
  }
  if (afterExt) {
    return PIC_PROXY_EXTS.has(afterExt) ? afterExt : null
  }
  return beforeExt && PIC_PROXY_EXTS.has(beforeExt) ? beforeExt : null
}

const isLikelyImageProxyUrl = (rawUrl: string, headers: IncomingHttpHeaders | undefined): boolean => {
  try {
    const parsed = new URL(rawUrl)
    const ext = extractEffectiveProxyExtension(parsed.pathname)
    if (ext && PIC_PROXY_EXTS.has(ext)) return true
    if (ext && !PIC_PROXY_EXTS.has(ext)) return false
  } catch {
    return false
  }
  const accept = headers?.accept
  const acceptStr = Array.isArray(accept) ? accept.join(',') : (accept ?? '')
  return acceptStr.toLowerCase().includes('image/')
}

const buildUpstreamHeadersForTarget = (
  baseHeaders: Record<string, string | string[]>,
  targetUrl: string,
  isImageRequest: boolean
): Record<string, string | string[]> => {
  const headers: Record<string, string | string[]> = { ...baseHeaders }
  delete headers.referer
  delete headers.Referer
  const cdnHeaders = getCoverCdnHeaders(targetUrl)
  if (cdnHeaders.Referer) {
    headers.referer = cdnHeaders.Referer
  }
  if (isImageRequest) {
    const hasUa = Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')
    if (!hasUa && cdnHeaders['User-Agent']) {
      headers['user-agent'] = cdnHeaders['User-Agent']
    }
    const hasAccept = Object.keys(headers).some((k) => k.toLowerCase() === 'accept')
    if (!hasAccept && cdnHeaders.Accept) {
      headers.accept = cdnHeaders.Accept
    }
  }
  return headers
}

const waitWithAbort = (delayMs: number, signal?: AbortSignal): Promise<void> => {
  if (delayMs <= 0) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
] as const

const EXCLUDED_REQUEST_HEADERS = new Set<string>([
  ...HOP_BY_HOP_HEADERS,
  'host',
  'origin',
  'referer',
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'cookie',
  'authorization',
])

const EXCLUDED_RESPONSE_HEADERS = new Set<string>([...HOP_BY_HOP_HEADERS, 'set-cookie'])

const filterProxyHeaders = (
  headers: IncomingHttpHeaders | undefined,
  excluded: ReadonlySet<string>
): Record<string, string | string[]> => {
  const filtered: Record<string, string | string[]> = {}
  if (!headers) return filtered
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || excluded.has(k.toLowerCase())) continue
    filtered[k] = v
  }
  return filtered
}

const filterProxyResponseHeaders = (headers: IncomingHttpHeaders): Record<string, string | string[]> => {
  const filtered = filterProxyHeaders(headers, EXCLUDED_RESPONSE_HEADERS)
  const disposition = filtered['content-disposition']
  if (typeof disposition === 'string') {
    const match = /filename\*=UTF-8''[^;]+/i.exec(disposition)
    if (match) {
      filtered['content-disposition'] = `attachment; ${match[0]}`
    }
  }
  return filtered
}

class DisallowedProxyExtensionError extends Error {
  constructor(url: string) {
    super(`Disallowed proxy file extension for URL: ${url}`)
    this.name = 'DisallowedProxyExtensionError'
  }
}

export const isAllowedProxyExtension = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl)
    const ext = extractEffectiveProxyExtension(parsed.pathname)
    if (ext === null) return false
    return !ext || ALLOWED_PROXY_EXTS.has(ext)
  } catch {
    return false
  }
}

export interface SafeProxyUrlHandlerOptions {
  limiter: ProxyConcurrencyLimiter
  dnsResolver?: DnsResolver
  transport?: SafeProxyTransport
  maxRedirects?: number
  timeoutMs?: number
  /** Retry backoff delays (ms) for transient image proxy failures (default: [200, 500]). */
  imageRetryDelaysMs?: readonly number[]
  authorizeRequest?: (ctx: Koa.Context) => Promise<boolean>
  onWarn?: (message: string) => void
  onError?: (message: string, err: unknown) => void
}

export const handleSafeProxyUrlRequest = async (
  ctx: Koa.Context,
  targetUrl: string,
  options: SafeProxyUrlHandlerOptions
): Promise<void> => {
  if (options.authorizeRequest) {
    const authorized = await options.authorizeRequest(ctx)
    if (!authorized) {
      ctx.status = 403
      ctx.body = 'Forbidden'
      return
    }
  }

  if (!targetUrl || targetUrl.length > DEFAULT_MAX_URL_LENGTH) {
    ctx.status = 400
    ctx.body = 'Bad Request'
    return
  }

  const release = options.limiter.acquire()
  if (!release) {
    ctx.set('Retry-After', String(options.limiter.retryAfterSeconds))
    ctx.status = 503
    ctx.body = 'Too Many Concurrent Proxy Streams'
    return
  }

  const abortController = new AbortController()
  const onClientAbort = () => {
    if (!ctx.res.writableEnded) {
      abortController.abort()
    }
  }
  ctx.req.once('close', onClientAbort)
  ctx.res.once('close', onClientAbort)

  let handedOffToStream = false
  try {
    const isImageReq = isLikelyImageProxyUrl(targetUrl, ctx.headers) && !ctx.headers.range
    const retryDelays = isImageReq ? (options.imageRetryDelaysMs ?? DEFAULT_IMAGE_RETRY_DELAYS_MS) : []
    const baseForwardHeaders = filterProxyHeaders(ctx.headers, EXCLUDED_REQUEST_HEADERS)
    const forwardHeaders = buildUpstreamHeadersForTarget(baseForwardHeaders, targetUrl, isImageReq)

    let upstream: SafeProxyFetchResult | null = null
    let lastError: unknown = null
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (attempt > 0) {
        await waitWithAbort(retryDelays[attempt - 1], abortController.signal)
      }
      try {
        const candidate = await fetchSafeProxyStream(targetUrl, {
          headers: forwardHeaders,
          dnsResolver: options.dnsResolver,
          transport: options.transport,
          maxRedirects: options.maxRedirects,
          timeoutMs: options.timeoutMs,
          signal: abortController.signal,
          onValidatedTarget: (validated) => {
            if (!isAllowedProxyExtension(validated.url.href)) {
              throw new DisallowedProxyExtensionError(validated.url.href)
            }
          },
        })

        const isRetryableStatus =
          isImageReq &&
          attempt < retryDelays.length &&
          RETRYABLE_UPSTREAM_STATUS_CODES.has(candidate.statusCode)
        if (isRetryableStatus) {
          candidate.body.destroy()
          options.onWarn?.(
            `Proxy image upstream ${candidate.statusCode}, retrying (${attempt + 1}/${retryDelays.length}): ${targetUrl}`
          )
          continue
        }

        upstream = candidate
        lastError = null
        break
      } catch (err) {
        if (
          err instanceof SsrfBlockedError ||
          err instanceof DisallowedProxyExtensionError ||
          abortController.signal.aborted
        ) {
          throw err
        }
        lastError = err
        if (!isImageReq || attempt >= retryDelays.length) {
          throw err
        }
        options.onWarn?.(
          `Proxy image upstream error, retrying (${attempt + 1}/${retryDelays.length}): ${targetUrl} (${String(err)})`
        )
      }
    }

    if (!upstream) {
      throw lastError ?? new Error('Proxy upstream unavailable')
    }

    if (!upstream.statusCode || upstream.statusCode < 200 || (upstream.statusCode >= 300 && upstream.statusCode !== 304)) {
      upstream.body.destroy()
      options.onWarn?.(`Proxy request failed: ${upstream.statusCode}, url: ${targetUrl}`)
      ctx.status = 404
      ctx.body = 'Not Found'
      return
    }

    const responseHeaders = filterProxyResponseHeaders(upstream.headers)
    if (isImageReq && upstream.statusCode === 200 && !responseHeaders['cache-control']) {
      const contentType = String(responseHeaders['content-type'] ?? '').toLowerCase()
      if (!contentType || contentType.startsWith('image/')) {
        responseHeaders['cache-control'] = 'public, max-age=86400'
      }
    }
    ctx.status = upstream.statusCode
    for (const [k, v] of Object.entries(responseHeaders)) {
      if (!v) continue
      try {
        ctx.set(k, v)
      } catch (e) {
        options.onWarn?.(`invalid header: ${k} (${String(e)})`)
      }
    }

    handedOffToStream = true
    attachStreamRelease(upstream.body, ctx.res, release)
    ctx.body = upstream.body
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      options.onWarn?.(`Blocked SSRF proxy target (${err.code}): ${targetUrl}`)
      ctx.status = 403
      ctx.body = 'Forbidden'
      return
    }
    if (err instanceof DisallowedProxyExtensionError) {
      options.onWarn?.(`Not allowed file type, url: ${targetUrl}`)
      ctx.status = 404
      ctx.body = 'Not Found'
      return
    }
    if (abortController.signal.aborted) {
      ctx.status = 499
      return
    }
    options.onError?.(`proxyRequestByUrl error, url: ${targetUrl}`, err)
    ctx.status = 500
    ctx.body = 'Internal Server Error'
  } finally {
    ctx.req.off('close', onClientAbort)
    ctx.res.off('close', onClientAbort)
    if (!handedOffToStream) {
      release()
    }
  }
}

