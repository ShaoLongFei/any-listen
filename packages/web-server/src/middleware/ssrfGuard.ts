import dns from 'node:dns'
import http, { type IncomingHttpHeaders, type IncomingMessage } from 'node:http'
import https from 'node:https'
import net, { type LookupFunction } from 'node:net'
import path from 'node:path'
import type { Readable } from 'node:stream'

import { MEDIA_FILE_TYPES, PIC_FILE_TYPES } from '@any-listen/common/constants'
import { getCoverCdnHeaders } from '@any-listen/common/coverUrl'
import type Koa from 'koa'

export interface ResolvedAddress {
  address: string
  family: number
}

export type DnsResolver = (hostname: string) => Promise<readonly ResolvedAddress[]>

export interface SsrfGuardOptions {
  dnsResolver?: DnsResolver
  maxUrlLength?: number
}

export interface ValidatedProxyTarget {
  url: URL
  hostname: string
  addresses: readonly ResolvedAddress[]
}

export class SsrfBlockedError extends Error {
  readonly code: string

  constructor(message: string, code = 'SSRF_BLOCKED') {
    super(message)
    this.name = 'SsrfBlockedError'
    this.code = code
  }
}

const DEFAULT_MAX_URL_LENGTH = 4096
const DEFAULT_MAX_REDIRECTS = 5
const DEFAULT_TIMEOUT_MS = 15_000
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata'])
const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa']

export const defaultDnsResolver: DnsResolver = async (hostname: string): Promise<readonly ResolvedAddress[]> => {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true })
  return results.map((entry) => ({
    address: entry.address,
    family: entry.family,
  }))
}

const stripBracketsAndZone = (rawIp: string): string => {
  let cleaned = rawIp.trim()
  if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
    cleaned = cleaned.slice(1, -1)
  }
  const zoneIdx = cleaned.indexOf('%')
  if (zoneIdx !== -1) {
    cleaned = cleaned.slice(0, zoneIdx)
  }
  return cleaned.toLowerCase()
}

const parseIpv4ToUint32 = (ip: string): number | null => {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    if (part.length > 1 && part.startsWith('0')) return null
    const octet = Number(part)
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null
    value = ((value << 8) | octet) >>> 0
  }
  return value
}

const isFakeIpIpv4Uint32 = (addr: number): boolean => {
  // 198.18.0.0/15 (RFC 2544 benchmarking, widely used by transparent proxy Fake-IP DNS such as Clash/Mihomo/Sing-box)
  return ((addr & 0xfffe0000) >>> 0) === 0xc6120000
}

const isBlockedIpv4Uint32 = (addr: number, allowTransparentProxyFakeIp = false): boolean => {
  const firstOctet = addr >>> 24
  const firstTwoOctets = addr >>> 16
  const firstThreeOctets = addr >>> 8

  // 0.0.0.0/8 (unspecified / "this network")
  if (firstOctet === 0) return true
  // 10.0.0.0/8 (RFC 1918)
  if (firstOctet === 10) return true
  // 100.64.0.0/10 (CGNAT / RFC 6598: 100.64.0.0 - 100.127.255.255)
  if (((addr & 0xffc00000) >>> 0) === 0x64400000) return true
  // 127.0.0.0/8 (loopback)
  if (firstOctet === 127) return true
  // 169.254.0.0/16 (link-local / cloud metadata)
  if (firstTwoOctets === 0xa9fe) return true
  // 172.16.0.0/12 (RFC 1918: 172.16.0.0 - 172.31.255.255)
  if (((addr & 0xfff00000) >>> 0) === 0xac100000) return true
  // 192.0.0.0/24 (IETF protocol assignments)
  if (firstThreeOctets === 0xc00000) return true
  // 192.168.0.0/16 (RFC 1918)
  if (firstTwoOctets === 0xc0a8) return true
  // 198.18.0.0/15 (benchmarking / RFC 2544; blocked for direct IP literals, allowed when resolved by host DNS for public domains)
  if (isFakeIpIpv4Uint32(addr)) return !allowTransparentProxyFakeIp
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved / broadcast 255.255.255.255)
  if (firstOctet >= 224) return true

  return false
}

type Ipv6Groups = readonly [number, number, number, number, number, number, number, number]

const parseIpv6ToGroups = (rawIp: string): Ipv6Groups | null => {
  const ip = stripBracketsAndZone(rawIp)
  if (!ip || !ip.includes(':')) return null

  const doubleColonIdx = ip.indexOf('::')
  if (doubleColonIdx !== -1 && ip.indexOf('::', doubleColonIdx + 2) !== -1) {
    return null
  }

  const expandPart = (segment: string): number[] | null => {
    if (!segment) return []
    const tokens = segment.split(':')
    const out: number[] = []
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.includes('.')) {
        // Embedded dotted-quad IPv4 is only valid as the final segment
        if (i !== tokens.length - 1) return null
        const v4 = parseIpv4ToUint32(token)
        if (v4 === null) return null
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff)
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null
        out.push(parseInt(token, 16))
      }
    }
    return out
  }

  let groups: number[]
  if (doubleColonIdx !== -1) {
    const leftRaw = ip.slice(0, doubleColonIdx)
    const rightRaw = ip.slice(doubleColonIdx + 2)
    // Embedded IPv4 cannot appear before ::
    if (leftRaw.includes('.')) return null
    const left = expandPart(leftRaw)
    const right = expandPart(rightRaw)
    if (!left || !right) return null
    const missing = 8 - (left.length + right.length)
    if (missing < 1) return null
    groups = [...left, ...new Array<number>(missing).fill(0), ...right]
  } else {
    const parsed = expandPart(ip)
    if (!parsed || parsed.length !== 8) return null
    groups = parsed
  }

  if (groups.length !== 8) return null
  return [
    groups[0],
    groups[1],
    groups[2],
    groups[3],
    groups[4],
    groups[5],
    groups[6],
    groups[7],
  ] as const
}

const isBlockedIpv6Groups = (groups: Ipv6Groups): boolean => {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups

  // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible ::x.x.x.x)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true

  // ::ffff:0:0/96 (IPv4-mapped IPv6 — block unconditionally to prevent bypass)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) return true

  // ::ffff:0:0:0/96 (IPv4-translated IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true

  // 100::/64 (discard-only RFC 6666)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true

  // 64:ff9b::/96 (NAT64 well-known prefix — inspect embedded IPv4)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const embeddedV4 = ((g6 << 16) | g7) >>> 0
    return isBlockedIpv4Uint32(embeddedV4)
  }

  // 64:ff9b:1::/48 (NAT64 local-use prefix)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true

  // 2001:0000::/32 (Teredo tunneling)
  if (g0 === 0x2001 && g1 === 0x0000) return true

  // 2002::/16 (6to4 — inspect embedded IPv4 in g1:g2)
  if (g0 === 0x2002) {
    const embeddedV4 = ((g1 << 16) | g2) >>> 0
    return isBlockedIpv4Uint32(embeddedV4)
  }

  // fc00::/7 (Unique Local Addresses: fc00:: - fdff::)
  if ((g0 & 0xfe00) === 0xfc00) return true

  // fe80::/10 (Link-local: fe80:: - febf::)
  if ((g0 & 0xffc0) === 0xfe80) return true

  // fec0::/10 (Deprecated site-local)
  if ((g0 & 0xffc0) === 0xfec0) return true

  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true

  return false
}

export const isBlockedIp = (
  rawIp: string,
  options: { allowTransparentProxyFakeIp?: boolean } = {}
): boolean => {
  const cleaned = stripBracketsAndZone(rawIp)
  if (!cleaned) return true

  const v4 = parseIpv4ToUint32(cleaned)
  if (v4 !== null) {
    return isBlockedIpv4Uint32(v4, Boolean(options.allowTransparentProxyFakeIp))
  }

  if (cleaned.includes(':')) {
    const groups = parseIpv6ToGroups(cleaned)
    if (!groups) return true
    return isBlockedIpv6Groups(groups)
  }

  // Fail closed for unparseable IP strings
  return true
}

const normalizeHostname = (rawHostname: string): string => {
  return stripBracketsAndZone(rawHostname).replace(/\.+$/, '')
}

export const isBlockedHostname = (rawHostname: string): boolean => {
  const host = normalizeHostname(rawHostname)
  if (!host) return true
  if (BLOCKED_HOSTNAMES.has(host)) return true
  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (host.endsWith(suffix)) return true
  }
  return false
}

export const assertSafeProxyUrl = async (
  rawUrl: string,
  options: SsrfGuardOptions = {}
): Promise<ValidatedProxyTarget> => {
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > maxUrlLength) {
    throw new SsrfBlockedError('Invalid or overly long proxy URL', 'SSRF_INVALID_URL')
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new SsrfBlockedError('Malformed proxy URL', 'SSRF_INVALID_URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(`Disallowed URL scheme: ${parsed.protocol}`, 'SSRF_DISALLOWED_SCHEME')
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Credentials in proxy URL are not allowed', 'SSRF_DISALLOWED_CREDENTIALS')
  }

  const hostWithoutBrackets = stripBracketsAndZone(parsed.hostname)
  if (!hostWithoutBrackets) {
    throw new SsrfBlockedError('Empty hostname in proxy URL', 'SSRF_INVALID_HOST')
  }

  if (isBlockedHostname(hostWithoutBrackets)) {
    throw new SsrfBlockedError(`Blocked hostname: ${hostWithoutBrackets}`, 'SSRF_BLOCKED_HOST')
  }

  // Direct IP literal (IPv4 or IPv6)
  const ipVersion = net.isIP(hostWithoutBrackets)
  if (ipVersion !== 0 || hostWithoutBrackets.includes(':')) {
    if (isBlockedIp(hostWithoutBrackets)) {
      throw new SsrfBlockedError(`Blocked IP address: ${hostWithoutBrackets}`, 'SSRF_BLOCKED_IP')
    }
    return {
      url: parsed,
      hostname: hostWithoutBrackets,
      addresses: [{ address: hostWithoutBrackets, family: ipVersion || 6 }],
    }
  }

  // Resolve DNS (A + AAAA) and verify EVERY returned address
  const resolver = options.dnsResolver ?? defaultDnsResolver
  let resolved: readonly ResolvedAddress[]
  try {
    resolved = await resolver(hostWithoutBrackets)
  } catch {
    throw new SsrfBlockedError(`DNS resolution failed for host: ${hostWithoutBrackets}`, 'SSRF_DNS_FAILED')
  }

  if (!resolved || resolved.length === 0) {
    throw new SsrfBlockedError(`DNS resolution returned no addresses for host: ${hostWithoutBrackets}`, 'SSRF_DNS_EMPTY')
  }

  for (const entry of resolved) {
    if (!entry.address || isBlockedIp(entry.address, { allowTransparentProxyFakeIp: true })) {
      throw new SsrfBlockedError(
        `Blocked resolved IP address for host ${hostWithoutBrackets}`,
        'SSRF_BLOCKED_RESOLVED_IP'
      )
    }
  }

  return {
    url: parsed,
    hostname: hostWithoutBrackets,
    addresses: resolved,
  }
}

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

const createPinnedLookup = (addresses: readonly ResolvedAddress[]): LookupFunction => {
  const pinned: dns.LookupAddress[] = addresses.map((entry) => ({
    address: entry.address,
    family: entry.family === 6 ? 6 : 4,
  }))
  const first = pinned[0]

  const lookup: LookupFunction = (_hostname, options, callback) => {
    const isAll = typeof options === 'object' && options !== null && Boolean(options.all)
    if (isAll) {
      ;(callback as (err: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void)(null, pinned)
      return
    }
    ;(callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
      null,
      first.address,
      first.family
    )
  }

  return lookup
}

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

const isLikelyImageProxyUrl = (rawUrl: string, headers: IncomingHttpHeaders | undefined): boolean => {
  try {
    const parsed = new URL(rawUrl)
    const ext = path.extname(parsed.pathname).toLowerCase()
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
    const ext = path.extname(parsed.pathname).toLowerCase()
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

