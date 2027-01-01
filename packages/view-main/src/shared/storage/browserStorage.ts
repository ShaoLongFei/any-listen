export const BROWSER_STORAGE_PREFIX = 'koda:v1:' as const

export const BROWSER_STORAGE_KEYS = {
  'skin-id': `${BROWSER_STORAGE_PREFIX}skin-id`,
  'media-device-id': `${BROWSER_STORAGE_PREFIX}media-device-id`,
  'search-history': `${BROWSER_STORAGE_PREFIX}search-history`,
  'recent-commands': `${BROWSER_STORAGE_PREFIX}recent-commands`,
  'cache-summary': `${BROWSER_STORAGE_PREFIX}cache-summary`,
} as const

export const LEGACY_BROWSER_STORAGE_KEYS = [
  'update__download_failed_tip',
  'update__check_failed_tip',
  'window_info',
  'any-listen.skin-id',
  'any-listen.resource-cache-snapshot.v1',
  'koda.skin-id',
  'media_device_id',
  'search_history',
  'last_used_commands',
] as const

export const DEFAULT_CACHE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024
export const MAX_SEARCH_HISTORY_ITEMS = 10
export const MAX_RECENT_COMMANDS_ITEMS = 20

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
  readonly length?: number
  key?(index: number): string | null
}

export interface PersistedCacheSummary {
  totalSize: number
  quotaBytes: number
  audioSize: number
  audioCount: number
  legacySize: number
  legacyCount: number
  trackCount: number
  coverCount: number
  lyricCount: number
  commentTrackCount: number
  urlCount: number
  updatedAt: number
}

export interface BrowserStorageSchemaMap {
  'skin-id': string | null
  'media-device-id': string
  'search-history': string[]
  'recent-commands': string[]
  'cache-summary': PersistedCacheSummary | null
}

export type BrowserStorageKey = keyof BrowserStorageSchemaMap

interface StorageSchemaEntry<T> {
  readonly storageKey: string
  readonly defaultValue: () => T
  readonly parse: (raw: unknown) => T
  readonly serialize: (value: T) => string | null
}

const safeNonNegNumber = (val: unknown, fallback = 0): number =>
  typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback

const parseNonEmptyString = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

const parseStringList = (raw: unknown, maxItems: number): string[] => {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      result.push(item)
      if (result.length >= maxItems) break
    }
  }
  return result
}

const parseCacheSummary = (raw: unknown): PersistedCacheSummary | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  return {
    totalSize: safeNonNegNumber(record.totalSize),
    quotaBytes: safeNonNegNumber(record.quotaBytes, DEFAULT_CACHE_QUOTA_BYTES) || DEFAULT_CACHE_QUOTA_BYTES,
    audioSize: safeNonNegNumber(record.audioSize),
    audioCount: safeNonNegNumber(record.audioCount),
    legacySize: safeNonNegNumber(record.legacySize),
    legacyCount: safeNonNegNumber(record.legacyCount),
    trackCount: safeNonNegNumber(record.trackCount),
    coverCount: safeNonNegNumber(record.coverCount),
    lyricCount: safeNonNegNumber(record.lyricCount),
    commentTrackCount: safeNonNegNumber(record.commentTrackCount),
    urlCount: safeNonNegNumber(record.urlCount),
    updatedAt: safeNonNegNumber(record.updatedAt),
  }
}

const BROWSER_STORAGE_SCHEMAS: { readonly [K in BrowserStorageKey]: StorageSchemaEntry<BrowserStorageSchemaMap[K]> } = {
  'skin-id': {
    storageKey: BROWSER_STORAGE_KEYS['skin-id'],
    defaultValue: () => null,
    parse: parseNonEmptyString,
    serialize: (value) => (value ? JSON.stringify(value) : null),
  },
  'media-device-id': {
    storageKey: BROWSER_STORAGE_KEYS['media-device-id'],
    defaultValue: () => 'default',
    parse: (raw) => parseNonEmptyString(raw) ?? 'default',
    serialize: (value) => JSON.stringify(parseNonEmptyString(value) ?? 'default'),
  },
  'search-history': {
    storageKey: BROWSER_STORAGE_KEYS['search-history'],
    defaultValue: () => [],
    parse: (raw) => parseStringList(raw, MAX_SEARCH_HISTORY_ITEMS),
    serialize: (value) => JSON.stringify(parseStringList(value, MAX_SEARCH_HISTORY_ITEMS)),
  },
  'recent-commands': {
    storageKey: BROWSER_STORAGE_KEYS['recent-commands'],
    defaultValue: () => [],
    parse: (raw) => parseStringList(raw, MAX_RECENT_COMMANDS_ITEMS),
    serialize: (value) => JSON.stringify(parseStringList(value, MAX_RECENT_COMMANDS_ITEMS)),
  },
  'cache-summary': {
    storageKey: BROWSER_STORAGE_KEYS['cache-summary'],
    defaultValue: () => null,
    parse: parseCacheSummary,
    serialize: (value) => (value ? JSON.stringify(parseCacheSummary(value)) : null),
  },
}

const resolveStorage = (storage?: StorageLike | null): StorageLike | null => {
  if (storage !== undefined) return storage
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  } catch {
    return null
  }
}

export const getBrowserStorageKey = <K extends BrowserStorageKey>(key: K): (typeof BROWSER_STORAGE_KEYS)[K] =>
  BROWSER_STORAGE_KEYS[key]

export const readBrowserStorage = <K extends BrowserStorageKey>(
  key: K,
  storage?: StorageLike | null
): BrowserStorageSchemaMap[K] => {
  const schema = BROWSER_STORAGE_SCHEMAS[key]
  const target = resolveStorage(storage)
  if (!target) return schema.defaultValue()

  try {
    const raw = target.getItem(schema.storageKey)
    if (raw === null) return schema.defaultValue()
    const parsed: unknown = JSON.parse(raw)
    return schema.parse(parsed)
  } catch {
    return schema.defaultValue()
  }
}

export const writeBrowserStorage = <K extends BrowserStorageKey>(
  key: K,
  value: BrowserStorageSchemaMap[K],
  storage?: StorageLike | null
): boolean => {
  const schema = BROWSER_STORAGE_SCHEMAS[key]
  const target = resolveStorage(storage)
  if (!target) return false

  try {
    const normalized = schema.parse(value)
    const serialized = schema.serialize(normalized)
    if (serialized === null) {
      target.removeItem?.(schema.storageKey)
    } else {
      target.setItem(schema.storageKey, serialized)
    }
    return true
  } catch {
    return false
  }
}

export const removeBrowserStorage = (key: BrowserStorageKey, storage?: StorageLike | null): boolean => {
  const schema = BROWSER_STORAGE_SCHEMAS[key]
  const target = resolveStorage(storage)
  if (!target?.removeItem) return false

  try {
    target.removeItem(schema.storageKey)
    return true
  } catch {
    return false
  }
}

const KNOWN_CURRENT_STORAGE_KEYS = new Set<string>(Object.values(BROWSER_STORAGE_KEYS))

const isLegacyPrefixedKey = (key: string): boolean => {
  if (KNOWN_CURRENT_STORAGE_KEYS.has(key)) return false
  if (key.startsWith('any-listen.')) return true
  if (key.startsWith('koda.')) return true
  if (key.startsWith('koda:v') && !key.startsWith(BROWSER_STORAGE_PREFIX)) return true
  return false
}

let defaultStoragePurged = false

/**
 * One-shot sweep removing legacy unprefixed, `any-listen.*`, `koda.*`, and dead browser storage keys.
 * Never throws on restricted or unavailable storage.
 */
export const purgeLegacyBrowserStorage = (storage?: StorageLike | null): string[] => {
  const isDefaultTarget = storage === undefined
  if (isDefaultTarget && defaultStoragePurged) return []

  const target = resolveStorage(storage)
  if (isDefaultTarget) {
    defaultStoragePurged = true
  }
  if (!target?.removeItem) return []

  const keysToRemove = new Set<string>(LEGACY_BROWSER_STORAGE_KEYS)

  try {
    if (typeof target.length === 'number' && typeof target.key === 'function') {
      for (let i = 0; i < target.length; i += 1) {
        const existingKey = target.key(i)
        if (existingKey && isLegacyPrefixedKey(existingKey)) {
          keysToRemove.add(existingKey)
        }
      }
    }
  } catch {
    // Ignore enumeration failure and still attempt explicit legacy key removal.
  }

  const removed: string[] = []
  for (const legacyKey of keysToRemove) {
    try {
      const existed = target.getItem(legacyKey) !== null
      target.removeItem(legacyKey)
      if (existed) {
        removed.push(legacyKey)
      }
    } catch {
      // Ignore per-key removal failure.
    }
  }
  return removed
}

export const resetLegacyPurgeGuardForTesting = (): void => {
  defaultStoragePurged = false
}
