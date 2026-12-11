export const SEARCH_HISTORY_KEY = 'search_history'
export const MAX_HISTORY = 10

/** Return newest-first search history, excluding blank and command submissions. */
export const nextHistory = (previous: readonly string[], submitted: string): string[] => {
  const value = submitted.trim()
  if (!value || value.startsWith('>')) return [...previous].slice(0, MAX_HISTORY)
  return [value, ...previous.filter((item) => item !== value)].slice(0, MAX_HISTORY)
}

export const readHistory = (): string[] => {
  try {
    const raw = globalThis.localStorage?.getItem(SEARCH_HISTORY_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, MAX_HISTORY)
  } catch {
    return []
  }
}

export const writeHistory = (history: readonly string[]): void => {
  try {
    globalThis.localStorage?.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY)))
  } catch {
    // Storage can be disabled or unavailable; search remains usable.
  }
}

export const removeHistoryItem = (history: readonly string[], value: string): string[] =>
  history.filter((item) => item !== value)

export const clearHistory = (): string[] => []
