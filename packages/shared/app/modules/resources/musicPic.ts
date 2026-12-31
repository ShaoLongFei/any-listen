import {
  buildCoverUrlVariants,
  getCoverCdnHeaders,
  normalizeCoverUrl,
} from '@any-listen/common/coverUrl'

import { services } from '../resources/shared'
import { findMusicAlternativesParallel } from './tools'
import { allowedUrl, buildExtSourceId, getExtSource } from './utils'

const PROBE_TIMEOUT_MS = 4_000
const PROBE_OK_TTL_MS = 30 * 60 * 1000
const PROBE_FAIL_TTL_MS = 10 * 60 * 1000
const PROBE_CACHE_MAX = 2000
const ALT_PIC_SEARCH_TIMEOUT_MS = 6_000

const probeCache = new Map<string, { ok: boolean; expiresAt: number }>()

const getCachedProbe = (url: string): boolean | null => {
  const entry = probeCache.get(url)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    probeCache.delete(url)
    return null
  }
  return entry.ok
}

const setCachedProbe = (url: string, ok: boolean) => {
  if (probeCache.size >= PROBE_CACHE_MAX) {
    const firstKey = probeCache.keys().next().value
    if (firstKey !== undefined) probeCache.delete(firstKey)
  }
  probeCache.set(url, {
    ok,
    expiresAt: Date.now() + (ok ? PROBE_OK_TTL_MS : PROBE_FAIL_TTL_MS),
  })
}

const isValidImageResponse = (res: Response): boolean => {
  if (res.status !== 200 && res.status !== 206) return false
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (contentType && !contentType.startsWith('image/') && !contentType.startsWith('application/octet-stream')) {
    return false
  }
  const contentLength = res.headers.get('content-length')
  if (contentLength !== null && contentLength.trim() === '0') {
    return false
  }
  return true
}

export const defaultProbeCoverUrl = async (url: string, signal?: AbortSignal): Promise<boolean> => {
  const cached = getCachedProbe(url)
  if (cached !== null) return cached

  const headers = getCoverCdnHeaders(url)
  const runFetch = async (method: 'HEAD' | 'GET'): Promise<Response> => {
    const timeoutSignal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
    return fetch(url, {
      method,
      headers: method === 'GET' ? { ...headers, Range: 'bytes=0-63' } : headers,
      redirect: 'follow',
      signal: combinedSignal,
    })
  }

  try {
    let res = await runFetch('HEAD')
    if (res.status === 405 || res.status === 403 || res.status === 400) {
      try {
        await res.body?.cancel()
      } catch {}
      res = await runFetch('GET')
    }
    const ok = isValidImageResponse(res)
    try {
      await res.body?.cancel()
    } catch {}
    setCachedProbe(url, ok)
    return ok
  } catch {
    if (!signal?.aborted) {
      setCachedProbe(url, false)
    }
    return false
  }
}

export const musicPicSearch = async ({
  extensionId,
  source,
  name,
  artist,
}: {
  extensionId: string
  source: string
  name: string
  artist?: string
}): Promise<string[]> => {
  return services.extensionSerive
    .resourceAction('musicPicSearch', {
      extensionId,
      source,
      name,
      artist,
    })
    .then((result) => {
      return result
    })
}

export const getMusicPicByExtensionSource = async ({
  extensionId,
  source,
  musicInfo,
}: {
  extensionId: string
  source: string
  musicInfo: AnyListen.Music.MusicInfoOnline
}): Promise<string> => {
  return services.extensionSerive
    .resourceAction('musicPic', {
      extensionId,
      source,
      musicInfo,
    })
    .then((result) => {
      if (!result) throw new Error('Get music pic failed')
      const normalized = normalizeCoverUrl(result)
      if (!normalized || !allowedUrl(normalized)) {
        throw new Error('Get music pic failed, url not allowed or invalid')
      }
      return normalized
    })
}

const handleGetMusicPic = async (
  {
    musicInfo,
  }: {
    musicInfo: AnyListen.Music.MusicInfoOnline
  },
  excludeList: string[] = []
): Promise<string> => {
  const source = getExtSource('musicPic', excludeList, musicInfo.meta.source)
  if (!source) throw new Error('Get url failed, no source')
  return getMusicPicByExtensionSource({
    extensionId: source.extensionId,
    source: source.id,
    musicInfo,
  }).catch(async (e) => {
    console.error(e)
    excludeList.push(buildExtSourceId(source.extensionId, source.id))
    return handleGetMusicPic({ musicInfo }, excludeList)
  })
}

export interface GetMusicPicOptions {
  musicInfo: AnyListen.Music.MusicInfo
  isRefresh?: boolean
  excludeUrls?: readonly string[]
}

export interface ResolveMusicPicDeps {
  fetchPrimaryPic: (musicInfo: AnyListen.Music.MusicInfoOnline) => Promise<string | null>
  findAlternativesParallel: (
    musicInfo: AnyListen.Music.MusicInfoOnline,
    onMatch: (altTrack: AnyListen.Music.MusicInfoOnline) => void,
    options?: { signal?: AbortSignal }
  ) => Promise<void>
  probeCoverUrl: (url: string, signal?: AbortSignal) => Promise<boolean>
  altSearchTimeoutMs?: number
}

const buildExcludedSet = (
  musicInfo: AnyListen.Music.MusicInfo,
  isRefresh: boolean,
  excludeUrls?: readonly string[]
): Set<string> => {
  const excluded = new Set<string>()
  const addExcluded = (raw: string | null | undefined) => {
    if (!raw) return
    const trimmed = raw.trim()
    if (!trimmed) return
    excluded.add(trimmed)
    const normalized = normalizeCoverUrl(trimmed)
    if (normalized) excluded.add(normalized)
  }
  if (excludeUrls) {
    for (const url of excludeUrls) addExcluded(url)
  }
  if (isRefresh && musicInfo.meta.picUrl) {
    addExcluded(musicInfo.meta.picUrl)
  }
  return excluded
}

const pickWorkingVariant = async (
  rawUrl: string | null | undefined,
  excluded: ReadonlySet<string>,
  probe: (url: string, signal?: AbortSignal) => Promise<boolean>,
  signal?: AbortSignal
): Promise<string | null> => {
  const variants = buildCoverUrlVariants(rawUrl)
  for (const variant of variants) {
    if (signal?.aborted) return null
    if (excluded.has(variant)) continue
    if (!allowedUrl(variant)) continue
    const ok = await probe(variant, signal).catch(() => false)
    if (ok) return variant
  }
  return null
}

export const resolveMusicPicWithDeps = async (
  data: GetMusicPicOptions,
  deps: ResolveMusicPicDeps
): Promise<string> => {
  const { musicInfo, isRefresh = false, excludeUrls } = data
  const excluded = buildExcludedSet(musicInfo, isRefresh, excludeUrls)

  // 1. Try existing meta.picUrl first when not refreshing (fast path with validation)
  if (!isRefresh && musicInfo.meta.picUrl) {
    const workingExisting = await pickWorkingVariant(musicInfo.meta.picUrl, excluded, deps.probeCoverUrl)
    if (workingExisting) return workingExisting
    excluded.add(musicInfo.meta.picUrl)
    const norm = normalizeCoverUrl(musicInfo.meta.picUrl)
    if (norm) excluded.add(norm)
  }

  // 2. Try primary platform musicPic resource (skipping known dead/excluded URLs)
  try {
    const primaryUrl = await deps.fetchPrimaryPic(musicInfo)
    if (primaryUrl) {
      const workingPrimary = await pickWorkingVariant(primaryUrl, excluded, deps.probeCoverUrl)
      if (workingPrimary) return workingPrimary
      excluded.add(primaryUrl)
      const norm = normalizeCoverUrl(primaryUrl)
      if (norm) excluded.add(norm)
    }
  } catch {
    // Fall through to cross-platform parallel cover search
  }

  // 3. Cross-platform parallel fallback: race alternative platforms for the first live cover
  const altController = new AbortController()
  const timeoutMs = deps.altSearchTimeoutMs ?? ALT_PIC_SEARCH_TIMEOUT_MS
  const timer = setTimeout(() => altController.abort(), timeoutMs)

  try {
    const winner = await new Promise<string | null>((resolve) => {
      let settled = false
      const pendingChecks: Promise<void>[] = []

      const finish = (url: string | null) => {
        if (settled) return
        settled = true
        altController.abort()
        resolve(url)
      }

      const inspectAlternative = async (altTrack: AnyListen.Music.MusicInfoOnline) => {
        if (settled || altController.signal.aborted) return
        // Prefer picUrl already present in search metadata before making an extra musicPic call
        if (altTrack.meta.picUrl) {
          const fromMeta = await pickWorkingVariant(
            altTrack.meta.picUrl,
            excluded,
            deps.probeCoverUrl,
            altController.signal
          )
          if (fromMeta) {
            finish(fromMeta)
            return
          }
        }
        if (settled || altController.signal.aborted) return
        try {
          const fetched = await deps.fetchPrimaryPic(altTrack)
          if (fetched && !settled && !altController.signal.aborted) {
            const fromApi = await pickWorkingVariant(fetched, excluded, deps.probeCoverUrl, altController.signal)
            if (fromApi) {
              finish(fromApi)
            }
          }
        } catch {
          // Ignore individual alternative platform failures
        }
      }

      void deps
        .findAlternativesParallel(
          musicInfo,
          (altTrack) => {
            if (settled || altController.signal.aborted) return
            pendingChecks.push(inspectAlternative(altTrack).catch(() => {}))
          },
          { signal: altController.signal }
        )
        .then(async () => {
          await Promise.allSettled(pendingChecks)
          finish(null)
        })
        .catch(() => {
          finish(null)
        })
    })

    if (winner) return winner
  } finally {
    clearTimeout(timer)
  }

  throw new Error('Get music pic failed across all sources')
}

export const getMusicPic = async (data: GetMusicPicOptions): Promise<string> => {
  return resolveMusicPicWithDeps(data, {
    fetchPrimaryPic: (track) => handleGetMusicPic({ musicInfo: track }),
    findAlternativesParallel: findMusicAlternativesParallel,
    probeCoverUrl: defaultProbeCoverUrl,
  })
}
