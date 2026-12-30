export type CommandGroup = 'search' | 'playback' | 'navigation' | 'theme'

export interface CommandItem {
  id: string
  title: string
  subtitle?: string
  group: CommandGroup
  keywords?: readonly string[]
  shortcut?: string
  icon?: string
  swatch?: string
  active?: boolean
  disabled?: boolean
  priority?: number
  execute: () => void | Promise<void>
}

export interface FuzzyMatchResult {
  matched: boolean
  score: number
  matchedIndices: number[]
}

export interface RankedCommandItem {
  item: CommandItem
  score: number
  titleIndices: number[]
}

export interface KeyboardEventLike {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  isComposing?: boolean
  keyCode?: number
}

const GROUP_ORDER: Record<CommandGroup, number> = {
  search: 0,
  playback: 1,
  navigation: 2,
  theme: 3,
}

const BOUNDARY_CHARS = new Set([' ', '-', '_', '/', '.', ':', '(', ')', '·'])

function isWordBoundary(text: string, index: number): boolean {
  if (index <= 0) return true
  const prev = text[index - 1]
  const curr = text[index]
  if (BOUNDARY_CHARS.has(prev)) return true
  // camelCase boundary
  return prev >= 'a' && prev <= 'z' && curr >= 'A' && curr <= 'Z'
}

/**
 * Pure zero-dependency fuzzy matcher supporting exact, prefix, substring, and subsequence matching.
 * Returns a positive score and matched character indices for highlighting.
 */
export function fuzzyMatch(rawQuery: string, text: string): FuzzyMatchResult {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    return { matched: true, score: 0, matchedIndices: [] }
  }
  if (!text) {
    return { matched: false, score: 0, matchedIndices: [] }
  }

  const lowerText = text.toLowerCase()

  // Fast path: exact match
  if (lowerText === query) {
    const indices = Array.from({ length: text.length }, (_, i) => i)
    return { matched: true, score: 2000 + Math.max(0, 100 - text.length), matchedIndices: indices }
  }

  // Fast path: contiguous substring match (prefix gets extra boost)
  const directIdx = lowerText.indexOf(query)
  if (directIdx !== -1) {
    const indices = Array.from({ length: query.length }, (_, i) => directIdx + i)
    let score = 1000
    if (directIdx === 0) {
      score += 400
    } else if (isWordBoundary(text, directIdx)) {
      score += 220
    }
    // Prefer tighter / shorter targets
    score += Math.max(0, 120 - (text.length - query.length) * 2)
    return { matched: true, score, matchedIndices: indices }
  }

  // Subsequence fuzzy match (skipping spaces in query)
  const compactQuery = query.replace(/\s+/g, '')
  if (!compactQuery) {
    return { matched: true, score: 0, matchedIndices: [] }
  }

  const matchedIndices: number[] = []
  let queryIdx = 0
  let consecutive = 0
  let score = 0

  for (let i = 0; i < lowerText.length && queryIdx < compactQuery.length; i++) {
    if (lowerText[i] === compactQuery[queryIdx]) {
      matchedIndices.push(i)
      score += 18
      if (i === 0) {
        score += 45
      } else if (isWordBoundary(text, i)) {
        score += 32
      }
      if (matchedIndices.length > 1 && matchedIndices[matchedIndices.length - 2] === i - 1) {
        consecutive += 1
        score += 14 + consecutive * 6
      } else {
        consecutive = 0
        if (matchedIndices.length > 1) {
          const gap = i - matchedIndices[matchedIndices.length - 2] - 1
          score -= Math.min(gap * 2, 18)
        }
      }
      queryIdx += 1
    }
  }

  if (queryIdx !== compactQuery.length) {
    return { matched: false, score: 0, matchedIndices: [] }
  }

  // Slight preference for shorter titles when subsequence scores tie
  score += Math.max(0, 60 - text.length)
  return { matched: true, score: Math.max(1, score), matchedIndices }
}

/**
 * Ranks and filters commands against a query string.
 * Supports multi-token queries matched across title, keywords, and subtitle.
 */
export function rankCommands(
  items: readonly CommandItem[],
  rawQuery: string,
  options?: { maxResults?: number }
): RankedCommandItem[] {
  const trimmed = rawQuery.trim()
  const enabledItems = items.filter((item) => !item.disabled)

  if (!trimmed) {
    const ordered = enabledItems
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const groupDiff = GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group]
        if (groupDiff !== 0) return groupDiff
        const prioDiff = (b.item.priority ?? 0) - (a.item.priority ?? 0)
        if (prioDiff !== 0) return prioDiff
        return a.idx - b.idx
      })
      .map(({ item }) => ({ item, score: item.priority ?? 0, titleIndices: [] as number[] }))
    return options?.maxResults ? ordered.slice(0, options.maxResults) : ordered
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean)
  const ranked: Array<RankedCommandItem & { originalIndex: number }> = []

  for (let i = 0; i < enabledItems.length; i++) {
    const item = enabledItems[i]
    const keywords = item.keywords ?? []
    const subtitle = item.subtitle ?? ''

    // Full-query match against title, keywords, subtitle
    const titleFull = fuzzyMatch(trimmed, item.title)
    let bestKeywordScore = 0
    for (const kw of keywords) {
      const m = fuzzyMatch(trimmed, kw)
      if (m.matched && m.score > bestKeywordScore) {
        bestKeywordScore = m.score
      }
    }
    const subtitleFull = subtitle ? fuzzyMatch(trimmed, subtitle) : { matched: false, score: 0, matchedIndices: [] }

    let totalScore = 0
    let titleIndices: number[] = []
    let matched = false

    if (titleFull.matched) {
      matched = true
      totalScore = titleFull.score * 2 + (item.priority ?? 0) * 5
      titleIndices = titleFull.matchedIndices
    } else if (bestKeywordScore > 0) {
      matched = true
      totalScore = Math.round(bestKeywordScore * 1.35) + (item.priority ?? 0) * 5
    } else if (subtitleFull.matched) {
      matched = true
      totalScore = Math.round(subtitleFull.score * 0.9) + (item.priority ?? 0) * 5
    } else if (tokens.length > 1) {
      // Multi-token fallback: every token must match title, any keyword, or subtitle
      let allMatched = true
      let tokenScoreSum = 0
      const mergedTitleIndices = new Set<number>()

      for (const token of tokens) {
        const tm = fuzzyMatch(token, item.title)
        if (tm.matched) {
          tokenScoreSum += tm.score * 1.6
          for (const idx of tm.matchedIndices) mergedTitleIndices.add(idx)
          continue
        }
        let kwBest = 0
        for (const kw of keywords) {
          const km = fuzzyMatch(token, kw)
          if (km.matched && km.score > kwBest) kwBest = km.score
        }
        if (kwBest > 0) {
          tokenScoreSum += kwBest * 1.1
          continue
        }
        const sm = subtitle ? fuzzyMatch(token, subtitle) : { matched: false, score: 0, matchedIndices: [] }
        if (sm.matched) {
          tokenScoreSum += sm.score * 0.8
          continue
        }
        allMatched = false
        break
      }

      if (allMatched) {
        matched = true
        totalScore = Math.round(tokenScoreSum / tokens.length) + (item.priority ?? 0) * 5
        titleIndices = Array.from(mergedTitleIndices).sort((a, b) => a - b)
      }
    }

    if (matched) {
      ranked.push({
        item,
        score: totalScore,
        titleIndices,
        originalIndex: i,
      })
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const prioDiff = (b.item.priority ?? 0) - (a.item.priority ?? 0)
    if (prioDiff !== 0) return prioDiff
    const groupDiff = GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group]
    if (groupDiff !== 0) return groupDiff
    return a.originalIndex - b.originalIndex
  })

  const results = ranked.map(({ item, score, titleIndices }) => ({ item, score, titleIndices }))
  return options?.maxResults ? results.slice(0, options.maxResults) : results
}

/**
 * Wraps keyboard selection index cleanly across [0, totalCount - 1].
 */
export function stepSelectionIndex(currentIndex: number, delta: 1 | -1, totalCount: number): number {
  if (totalCount <= 0) return -1
  if (currentIndex < 0 || currentIndex >= totalCount) {
    return delta > 0 ? 0 : totalCount - 1
  }
  return (((currentIndex + delta) % totalCount) + totalCount) % totalCount
}

/**
 * Checks whether a keyboard event is currently part of an IME composition session.
 */
export function isImeComposing(
  event: Pick<KeyboardEventLike, 'isComposing' | 'keyCode'>,
  composingFlag = false
): boolean {
  return Boolean(composingFlag || event.isComposing || event.keyCode === 229)
}

/**
 * Detects Cmd+K (macOS) or Ctrl+K (Windows/Linux) while strictly ignoring IME composition.
 */
export function isCommandPaletteShortcut(
  event: KeyboardEventLike,
  options?: { composing?: boolean }
): boolean {
  if (isImeComposing(event, options?.composing)) return false
  if (event.altKey || event.shiftKey) return false
  if (event.metaKey === event.ctrlKey) return false
  return event.key.toLowerCase() === 'k'
}

export interface TextSegment {
  text: string
  highlighted: boolean
}

/**
 * Splits a command title into highlighted / normal segments using matched character indices.
 */
export function highlightTextSegments(text: string, matchedIndices: readonly number[]): TextSegment[] {
  if (!text) return []
  if (!matchedIndices.length) return [{ text, highlighted: false }]

  const indexSet = new Set(matchedIndices)
  const segments: TextSegment[] = []
  let current = ''
  let currentHighlight = indexSet.has(0)

  for (let i = 0; i < text.length; i++) {
    const isHit = indexSet.has(i)
    if (isHit === currentHighlight) {
      current += text[i]
    } else {
      if (current) segments.push({ text: current, highlighted: currentHighlight })
      current = text[i]
      currentHighlight = isHit
    }
  }
  if (current) segments.push({ text: current, highlighted: currentHighlight })
  return segments
}
