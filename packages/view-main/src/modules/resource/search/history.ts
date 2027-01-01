import {
  BROWSER_STORAGE_KEYS,
  MAX_SEARCH_HISTORY_ITEMS,
  readBrowserStorage,
  writeBrowserStorage,
} from '../../../shared/storage/browserStorage'

export const SEARCH_HISTORY_KEY = BROWSER_STORAGE_KEYS['search-history']
export const MAX_HISTORY = MAX_SEARCH_HISTORY_ITEMS

/** Return newest-first search history, excluding blank and command submissions. */
export const nextHistory = (previous: readonly string[], submitted: string): string[] => {
  const value = submitted.trim()
  if (!value || value.startsWith('>')) return [...previous].slice(0, MAX_HISTORY)
  return [value, ...previous.filter((item) => item !== value)].slice(0, MAX_HISTORY)
}

export const readHistory = (): string[] => readBrowserStorage('search-history')

export const writeHistory = (history: readonly string[]): void => {
  writeBrowserStorage('search-history', [...history].slice(0, MAX_HISTORY))
}

export const removeHistoryItem = (history: readonly string[], value: string): string[] =>
  history.filter((item) => item !== value)

export const clearHistory = (): string[] => []
