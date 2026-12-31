import { collectCandidateCoverUrls } from '@any-listen/common/coverUrl'
import { buildUrl } from '@any-listen/web'

export interface ImageAttempt {
  /** Final URL assigned to `<img src>`. */
  url: string
  /** Backoff delay in ms before attempting this entry (0 = immediate). */
  delayMs: number
}

export interface BuildImageAttemptsOptions {
  enableProxy: boolean
  proxyServerHost: string
  isWeb: boolean
  /** Optional override for buildUrl in unit tests. */
  buildUrlFn?: (url: string, enableProxy: boolean, proxyServerHost: string) => string
  /** Optional override for current page protocol (e.g. 'https:'). */
  pageProtocol?: string
}

const isRemoteHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url)

const canDirectLoadOnPage = (url: string, pageProtocol: string): boolean => {
  if (!isRemoteHttpUrl(url)) return true
  // Avoid mixed-content failures when running on HTTPS
  if (pageProtocol === 'https:' && url.toLowerCase().startsWith('http://')) {
    return false
  }
  return true
}

const appendCacheBustForProxyUrl = (url: string, attempt: number): string => {
  // Only append retry query param to our own proxy endpoint so upstream signed CDN URLs remain untouched.
  if (!url.includes('/p_url/')) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}_r=${attempt}`
}

/**
 * Builds an ordered list of image load attempts:
 * 1. Primary normalized URLs across main + fallback sources (via preferred transport)
 * 2. Degraded CDN size/scheme variants (via preferred transport)
 * 3. Alternate transport (proxy <-> direct fallback on Web) for top primary candidates
 * 4. One delayed backoff retry on the top primary proxy/URL to recover from brief network blips
 */
export const buildImageAttempts = (
  src: string | null | undefined,
  fallbackSrcs: readonly (string | null | undefined)[] = [],
  options: BuildImageAttemptsOptions
): ImageAttempt[] => {
  const candidates = collectCandidateCoverUrls(src, fallbackSrcs)
  if (!candidates.length) return []

  const resolveUrl = options.buildUrlFn ?? buildUrl
  const pageProtocol =
    options.pageProtocol ?? (typeof window !== 'undefined' ? window.location.protocol : 'https:')

  const attempts: ImageAttempt[] = []
  const seenImmediate = new Set<string>()

  const pushImmediate = (url: string) => {
    if (!url || seenImmediate.has(url)) return
    seenImmediate.add(url)
    attempts.push({ url, delayMs: 0 })
  }

  // Pass 1: Preferred transport for all cleaned candidates & variants
  for (const candidate of candidates) {
    const resolved = resolveUrl(candidate, options.enableProxy, options.proxyServerHost)
    pushImmediate(resolved)
  }

  // Pass 2: Web transport toggle (proxy <-> direct) for up to top 2 remote candidates
  if (options.isWeb) {
    let toggled = 0
    for (const candidate of candidates) {
      if (toggled >= 2) break
      if (!isRemoteHttpUrl(candidate)) continue
      const altEnableProxy = !options.enableProxy
      if (!altEnableProxy && !canDirectLoadOnPage(candidate, pageProtocol)) continue
      const altResolved = resolveUrl(candidate, altEnableProxy, options.proxyServerHost)
      if (altResolved && !seenImmediate.has(altResolved)) {
        pushImmediate(altResolved)
        toggled += 1
      }
    }
  }

  // Pass 3: Delayed transient retry for the primary candidate (only when remote HTTP(S) or proxied)
  const firstCandidate = candidates[0]
  if (firstCandidate && isRemoteHttpUrl(firstCandidate)) {
    const primaryResolved = resolveUrl(firstCandidate, options.enableProxy, options.proxyServerHost)
    const retryUrl = appendCacheBustForProxyUrl(primaryResolved, 1)
    attempts.push({ url: retryUrl, delayMs: 650 })
    if (retryUrl !== primaryResolved) {
      attempts.push({ url: appendCacheBustForProxyUrl(primaryResolved, 2), delayMs: 1600 })
    }
  }

  return attempts
}
