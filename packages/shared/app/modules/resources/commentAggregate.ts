import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'

export const PER_PLATFORM_HOT_LIMIT = CONTRACT_CONSTANTS.commentAggregation.perPlatformHotLimit
export const AGGREGATED_HOT_LIMIT = CONTRACT_CONSTANTS.commentAggregation.aggregatedHotLimit
export const PLATFORM_COMMENT_TIMEOUT_MS = CONTRACT_CONSTANTS.commentAggregation.platformCommentTimeoutMs

export interface CommentPlatformDescriptor {
  extensionId: string
  id: string
}

export interface PlatformCommentBatch {
  source: string
  list: Koda.Resource.MusicCommentItem[]
}

const normalizeCommentText = (text: string): string => text.replace(/\s+/g, ' ').trim()

const dedupTextKey = (text: string): string => normalizeCommentText(text).toLowerCase()

const toLikedCount = (value?: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return value
}

const withPlatformPrefixId = (source: string, rawId: string, fallbackIndex: number): string => {
  const id = (rawId ?? '').trim() || String(fallbackIndex)
  const prefix = `${source}:`
  return id.startsWith(prefix) ? id : `${prefix}${id}`
}

/**
 * Merge hot comments from multiple platforms:
 * - Takes up to `perPlatformLimit` (default 20) valid comments from each platform.
 * - Deduplicates identical comment text across platforms, keeping the entry with higher `likedCount`.
 * - Ranks globally by `likedCount` descending and slices Top `maxTotal` (default 50).
 */
export const mergePlatformHotComments = (
  batches: ReadonlyArray<PlatformCommentBatch>,
  options: {
    perPlatformLimit?: number
    maxTotal?: number
    primarySource?: string
  } = {}
): Koda.Resource.MusicCommentItem[] => {
  const perPlatformLimit = Math.max(1, options.perPlatformLimit ?? PER_PLATFORM_HOT_LIMIT)
  const maxTotal = Math.max(1, options.maxTotal ?? AGGREGATED_HOT_LIMIT)
  const primarySource = options.primarySource ?? ''

  interface Candidate {
    item: Koda.Resource.MusicCommentItem
    source: string
    likes: number
    rankInPlatform: number
    order: number
  }

  const byText = new Map<string, Candidate>()
  const seenIds = new Set<string>()
  let order = 0

  for (const batch of batches) {
    const source = batch.source || 'unknown'
    let taken = 0
    for (let i = 0; i < (batch.list?.length ?? 0) && taken < perPlatformLimit; i++) {
      const raw = batch.list[i]
      if (!raw) continue
      const cleanText = normalizeCommentText(raw.text || '')
      if (!cleanText) continue

      const id = withPlatformPrefixId(source, raw.id, i)
      if (seenIds.has(id)) continue
      seenIds.add(id)

      const likes = toLikedCount(raw.likedCount)
      const item: Koda.Resource.MusicCommentItem = {
        ...raw,
        id,
        text: cleanText,
        likedCount: likes,
      }
      const candidate: Candidate = {
        item,
        source,
        likes,
        rankInPlatform: taken,
        order: order++,
      }
      taken++

      const textKey = dedupTextKey(cleanText)
      const existing = byText.get(textKey)
      if (!existing) {
        byText.set(textKey, candidate)
      } else if (
        candidate.likes > existing.likes ||
        (candidate.likes === existing.likes && candidate.source === primarySource && existing.source !== primarySource)
      ) {
        byText.set(textKey, candidate)
      }
    }
  }

  return Array.from(byText.values())
    .sort((a, b) => {
      if (b.likes !== a.likes) return b.likes - a.likes
      const aPrimary = a.source === primarySource ? 1 : 0
      const bPrimary = b.source === primarySource ? 1 : 0
      if (bPrimary !== aPrimary) return bPrimary - aPrimary
      const timeDiff = (b.item.time ?? 0) - (a.item.time ?? 0)
      if (timeDiff !== 0) return timeDiff
      if (a.rankInPlatform !== b.rankInPlatform) return a.rankInPlatform - b.rankInPlatform
      return a.order - b.order
    })
    .slice(0, maxTotal)
    .map((entry) => entry.item)
}

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  if (timeoutMs <= 0) return promise
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Comment platform fetch timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

export interface AggregatedHotCommentDeps {
  sources: ReadonlyArray<CommentPlatformDescriptor>
  findOnPlatform: (
    platform: CommentPlatformDescriptor,
    musicInfo: Koda.Music.MusicInfoOnline
  ) => Promise<Koda.Music.MusicInfoOnline | null>
  fetchPlatformHotComments: (
    platform: CommentPlatformDescriptor,
    targetMusic: Koda.Music.MusicInfoOnline,
    limit: number
  ) => Promise<Koda.Resource.MusicCommentItem[]>
  perPlatformLimit?: number
  maxTotal?: number
  timeoutMs?: number
}

/**
 * Query each available comment platform in parallel (up to Top 20 each),
 * merge & deduplicate, and return global Top 50 sorted by `likedCount` descending.
 */
export const fetchAggregatedHotComments = async (
  musicInfo: Koda.Music.MusicInfoOnline,
  deps: AggregatedHotCommentDeps
): Promise<Koda.IPCResource.MusicCommentResult> => {
  const perPlatformLimit = deps.perPlatformLimit ?? PER_PLATFORM_HOT_LIMIT
  const maxTotal = deps.maxTotal ?? AGGREGATED_HOT_LIMIT
  const timeoutMs = deps.timeoutMs ?? PLATFORM_COMMENT_TIMEOUT_MS

  // Deduplicate platforms by id; prefer matching extensionId if listed multiple times
  const uniquePlatforms: CommentPlatformDescriptor[] = []
  const seenPlatformIds = new Set<string>()
  for (const s of deps.sources) {
    if (!s?.id || seenPlatformIds.has(s.id)) continue
    seenPlatformIds.add(s.id)
    uniquePlatforms.push(s)
  }

  type PlatformAttemptResult =
    | { skipped: true }
    | { skipped: false; batch: PlatformCommentBatch | null }

  const settled = await Promise.allSettled(
    uniquePlatforms.map(async (platform): Promise<PlatformAttemptResult> => {
      const task = async (): Promise<PlatformAttemptResult> => {
        const target =
          platform.id === musicInfo.meta.source
            ? musicInfo
            : await deps.findOnPlatform(platform, musicInfo)
        if (!target) return { skipped: true }
        const list = await deps.fetchPlatformHotComments(platform, target, perPlatformLimit)
        if (!list?.length) return { skipped: false, batch: null }
        return { skipped: false, batch: { source: platform.id, list } }
      }
      return withTimeout(task(), timeoutMs)
    })
  )

  const batches: PlatformCommentBatch[] = []
  let succeededFetches = 0
  let rejectedCount = 0
  let firstError: unknown

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      if (!outcome.value.skipped) {
        succeededFetches++
        if (outcome.value.batch) {
          batches.push(outcome.value.batch)
        }
      }
    } else {
      rejectedCount++
      if (firstError === undefined) firstError = outcome.reason
    }
  }

  const merged = mergePlatformHotComments(batches, {
    perPlatformLimit,
    maxTotal,
    primarySource: musicInfo.meta.source,
  })

  if (merged.length === 0 && rejectedCount > 0 && succeededFetches === 0) {
    throw new Error('Failed to fetch hot comments from all comment platforms', { cause: firstError })
  }

  return {
    list: merged,
    total: merged.length,
    limit: maxTotal,
    page: 1,
  }
}
