import dns from 'node:dns'
import net, { type LookupFunction } from 'node:net'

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

export const DEFAULT_MAX_SSRF_URL_LENGTH = 4096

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

/**
 * Returns true if the given client IP belongs to loopback, RFC1918 LAN,
 * CGNAT/Tailscale (100.64.0.0/10), IPv6 ULA, or link-local ranges.
 * Handles IPv4-mapped IPv6 addresses (e.g. `::ffff:127.0.0.1`) commonly
 * produced by Node dual-stack sockets.
 */
export const isPrivateOrLocalClientIp = (rawIp: string | undefined): boolean => {
  if (!rawIp) return false
  let cleaned = stripBracketsAndZone(rawIp)
  if (!cleaned) return false
  if (cleaned.startsWith('::ffff:')) {
    cleaned = cleaned.slice('::ffff:'.length)
  }
  const v4 = parseIpv4ToUint32(cleaned)
  if (v4 !== null) {
    const firstOctet = v4 >>> 24
    const firstTwoOctets = v4 >>> 16
    if (firstOctet === 127) return true
    if (firstOctet === 10) return true
    if (((v4 & 0xffc00000) >>> 0) === 0x64400000) return true // 100.64.0.0/10 (Tailscale / CGNAT)
    if (((v4 & 0xfff00000) >>> 0) === 0xac100000) return true // 172.16.0.0/12
    if (firstTwoOctets === 0xc0a8) return true // 192.168.0.0/16
    if (firstTwoOctets === 0xa9fe) return true // 169.254.0.0/16
    return false
  }
  if (cleaned.includes(':')) {
    const groups = parseIpv6ToGroups(cleaned)
    if (!groups) return false
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups
    // ::1 loopback
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return true
    // fc00::/7 ULA (includes Tailscale IPv6 fd7a:115c:a1e0::/48)
    if ((g0 & 0xfe00) === 0xfc00) return true
    // fe80::/10 link-local
    if ((g0 & 0xffc0) === 0xfe80) return true
  }
  return false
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
  const maxUrlLength = options.maxUrlLength ?? DEFAULT_MAX_SSRF_URL_LENGTH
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

export const createPinnedLookup = (addresses: readonly ResolvedAddress[]): LookupFunction => {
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
