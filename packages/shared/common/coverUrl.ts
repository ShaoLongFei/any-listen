const HTTPS_UPGRADE_HOST_SUFFIXES = [
  'music.126.net',
  '126.net',
  'gtimg.cn',
  'qq.com',
  'kugou.com',
  'kuwo.cn',
  'migu.cn',
  'hdslb.com',
] as const

const QQ_EMPTY_MID_RE = /\/T00[12]R\d+x\d+M0000?(?:\.[a-z0-9]+)?(?:\?.*)?$/i
const INVALID_PATH_SEGMENT_RE = /(?:^|\/)(?:no_?pic|undefined|null)(?:\.[a-z0-9]+)?(?:\/|$|\?)/i
const KUGOU_EMPTY_STDMUSIC_RE = /kugou\.com\/stdmusic\/(?:\d+\/)?(?:\?.*)?$/i
const KUWO_EMPTY_ALBUMCOVER_RE = /kuwo\.cn\/star\/albumcover\/(?:\d+\/)?(?:\?.*)?$/i

export const COVER_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface NormalizeCoverUrlOptions {
  /** Target pixel size for `{size}` template placeholders (default: 500). */
  size?: number
}

const isLocalOrRelativeAssetUrl = (value: string): boolean => {
  return (
    value.startsWith('/') ||
    value.startsWith('data:') ||
    value.startsWith('blob:') ||
    value.startsWith('file://')
  )
}

const shouldUpgradeToHttps = (hostname: string): boolean => {
  const lower = hostname.toLowerCase()
  return HTTPS_UPGRADE_HOST_SUFFIXES.some((suffix) => lower === suffix || lower.endsWith(`.${suffix}`))
}

export const isKnownInvalidCoverUrl = (raw: string | null | undefined): boolean => {
  if (!raw) return true
  const trimmed = raw.trim()
  if (!trimmed) return true

  const lower = trimmed.toLowerCase()
  if (lower === 'no_pic' || lower === 'nopic' || lower === 'undefined' || lower === 'null') {
    return true
  }

  // Local / data / blob URLs are never treated as invalid remote placeholders.
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('file://')) {
    return false
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return false
  }

  if (QQ_EMPTY_MID_RE.test(trimmed)) return true
  if (KUGOU_EMPTY_STDMUSIC_RE.test(trimmed)) return true
  if (KUWO_EMPTY_ALBUMCOVER_RE.test(trimmed)) return true

  try {
    const withScheme = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    if (!parsed.hostname) return true
    if (INVALID_PATH_SEGMENT_RE.test(parsed.pathname)) return true
    return false
  } catch {
    return true
  }
}

export const normalizeCoverUrl = (
  raw: string | null | undefined,
  options: NormalizeCoverUrlOptions = {}
): string | null => {
  if (!raw) return null
  let trimmed = raw.trim()
  if (!trimmed) return null

  const targetSize = options.size ?? 500
  if (trimmed.includes('{size}') || trimmed.toLowerCase().includes('%7bsize%7d')) {
    trimmed = trimmed.replace(/\{size\}|%7bsize%7d/gi, String(targetSize))
  }

  if (isKnownInvalidCoverUrl(trimmed)) return null

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('file://')) {
    return trimmed
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed
  }
  if (trimmed.startsWith('//')) {
    trimmed = `https:${trimmed}`
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null

  if (parsed.protocol === 'http:' && shouldUpgradeToHttps(parsed.hostname)) {
    parsed.protocol = 'https:'
    trimmed = parsed.toString()
  }

  return trimmed
}

/**
 * Generates ordered fallback URL variants for a single raw cover URL:
 * e.g. NetEase stripped `?param`, QQ 300x300 fallback, Kugou 400/240/original fallback,
 * Kuwo 300/120 fallback, and original HTTP fallback when auto-upgraded to HTTPS.
 */
export const buildCoverUrlVariants = (
  raw: string | null | undefined,
  options: NormalizeCoverUrlOptions = {}
): string[] => {
  const primary = normalizeCoverUrl(raw, options)
  if (!primary) return []

  const variants: string[] = [primary]
  const pushUnique = (candidate: string | null | undefined) => {
    if (!candidate) return
    if (!variants.includes(candidate)) {
      variants.push(candidate)
    }
  }

  if (isLocalOrRelativeAssetUrl(primary)) {
    return variants
  }

  try {
    const parsed = new URL(primary)
    const host = parsed.hostname.toLowerCase()

    // NetEase: if thumbnail query ?param=... fails, try un-parameterized original image.
    if (host.includes('music.126.net') && parsed.search) {
      const stripped = new URL(primary)
      stripped.search = ''
      pushUnique(stripped.toString())
    }

    // QQ Music: T002R500x500M000xxx.jpg -> T002R300x300M000xxx.jpg
    if ((host.includes('gtimg.cn') || host.includes('qq.com')) && /T00([12])R(\d+)x\2M000/i.test(parsed.pathname)) {
      for (const fallbackSize of [300, 150]) {
        const replaced = primary.replace(/T00([12])R\d+x\d+M000/i, `T00$1R${fallbackSize}x${fallbackSize}M000`)
        pushUnique(replaced)
      }
    }

    // Kugou: /stdmusic/500/... -> /stdmusic/400/... -> /stdmusic/240/... -> /stdmusic/...
    if (host.includes('kugou.com') && /\/stdmusic\/\d+\//i.test(parsed.pathname)) {
      for (const fallbackSize of [400, 240, 150]) {
        pushUnique(primary.replace(/\/stdmusic\/\d+\//i, `/stdmusic/${fallbackSize}/`))
      }
      pushUnique(primary.replace(/\/stdmusic\/\d+\//i, '/stdmusic/'))
    }

    // Kuwo: /albumcover/500/... or /starheads/300/... -> 300 -> 120
    if (host.includes('kuwo.cn') && /\/(albumcover|starheads)\/\d+\//i.test(parsed.pathname)) {
      for (const fallbackSize of [300, 120]) {
        pushUnique(primary.replace(/\/(albumcover|starheads)\/\d+\//i, `/$1/${fallbackSize}/`))
      }
    }

    // If the raw URL was originally http:// and we auto-upgraded to https://, keep http:// as last resort.
    if (typeof raw === 'string' && raw.trim().toLowerCase().startsWith('http://') && primary.startsWith('https://')) {
      pushUnique(`http://${primary.slice(8)}`)
    }
  } catch {
    // Ignore malformed URLs after primary normalization.
  }

  return variants
}

/**
 * Merges a primary cover URL and optional fallback source URLs into a deduplicated queue.
 * Primary normalized URLs across all sources come first, followed by degraded size/scheme variants.
 */
export const collectCandidateCoverUrls = (
  primary: string | null | undefined,
  fallbacks: readonly (string | null | undefined)[] = [],
  options: NormalizeCoverUrlOptions = {}
): string[] => {
  const sources = [primary, ...fallbacks]
  const variantLists = sources.map((src) => buildCoverUrlVariants(src, options)).filter((list) => list.length > 0)
  if (!variantLists.length) return []

  const result: string[] = []
  const seen = new Set<string>()
  const push = (url: string) => {
    if (seen.has(url)) return
    seen.add(url)
    result.push(url)
  }

  // First pass: highest quality primary URL of every source (e.g. other aggregated platforms)
  for (const list of variantLists) {
    push(list[0])
  }
  // Second pass: degraded variants of each source
  for (const list of variantLists) {
    for (let i = 1; i < list.length; i++) {
      push(list[i])
    }
  }

  return result
}

export const getCoverCdnHeaders = (rawUrl: string): Record<string, string> => {
  const headers: Record<string, string> = {
    'User-Agent': COVER_BROWSER_USER_AGENT,
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  }

  let host = ''
  try {
    host = new URL(rawUrl).hostname.toLowerCase()
  } catch {
    host = rawUrl.toLowerCase()
  }

  if (host.includes('music.126.net') || host.includes('163.com')) {
    headers.Referer = 'https://music.163.com/'
  } else if (host.includes('gtimg.cn') || host.includes('qq.com')) {
    headers.Referer = 'https://y.qq.com/'
  } else if (host.includes('kugou.com')) {
    headers.Referer = 'https://www.kugou.com/'
  } else if (host.includes('kuwo.cn')) {
    headers.Referer = 'https://www.kuwo.cn/'
  } else if (host.includes('migu.cn')) {
    headers.Referer = 'https://music.migu.cn/'
  } else if (host.includes('hdslb.com') || host.includes('bilibili.com')) {
    headers.Referer = 'https://www.bilibili.com/'
  }

  return headers
}
