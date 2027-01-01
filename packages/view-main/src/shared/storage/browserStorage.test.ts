import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BROWSER_STORAGE_KEYS,
  DEFAULT_CACHE_QUOTA_BYTES,
  getBrowserStorageKey,
  LEGACY_BROWSER_STORAGE_KEYS,
  MAX_RECENT_COMMANDS_ITEMS,
  MAX_SEARCH_HISTORY_ITEMS,
  purgeLegacyBrowserStorage,
  readBrowserStorage,
  removeBrowserStorage,
  resetLegacyPurgeGuardForTesting,
  writeBrowserStorage,
  type StorageLike,
} from './browserStorage'

const createMemoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map<string, string>(Object.entries(initial))
  const storage: StorageLike & { dump: () => Record<string, string> } = {
    get length() {
      return map.size
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    dump: () => Object.fromEntries(map.entries()),
  }
  return storage
}

test('exposes versioned koda:v1:* storage keys and schema defaults', () => {
  assert.equal(getBrowserStorageKey('skin-id'), 'koda:v1:skin-id')
  assert.equal(getBrowserStorageKey('media-device-id'), 'koda:v1:media-device-id')
  assert.equal(getBrowserStorageKey('search-history'), 'koda:v1:search-history')
  assert.equal(getBrowserStorageKey('recent-commands'), 'koda:v1:recent-commands')
  assert.equal(getBrowserStorageKey('cache-summary'), 'koda:v1:cache-summary')

  const empty = createMemoryStorage()
  assert.equal(readBrowserStorage('skin-id', empty), null)
  assert.equal(readBrowserStorage('media-device-id', empty), 'default')
  assert.deepEqual(readBrowserStorage('search-history', empty), [])
  assert.deepEqual(readBrowserStorage('recent-commands', empty), [])
  assert.equal(readBrowserStorage('cache-summary', empty), null)
})

test('validates and round-trips typed values across all registered keys', () => {
  const storage = createMemoryStorage()

  assert.equal(writeBrowserStorage('skin-id', 'koda_aurora_night', storage), true)
  assert.equal(readBrowserStorage('skin-id', storage), 'koda_aurora_night')

  // Writing null removes nullable keys
  assert.equal(writeBrowserStorage('skin-id', null, storage), true)
  assert.equal(storage.getItem(BROWSER_STORAGE_KEYS['skin-id']), null)

  assert.equal(writeBrowserStorage('media-device-id', 'usb-dac-01', storage), true)
  assert.equal(readBrowserStorage('media-device-id', storage), 'usb-dac-01')

  const longHistory = Array.from({ length: 15 }, (_, i) => `q-${i}`)
  writeBrowserStorage('search-history', longHistory, storage)
  assert.equal(readBrowserStorage('search-history', storage).length, MAX_SEARCH_HISTORY_ITEMS)

  const longCommands = Array.from({ length: 25 }, (_, i) => `cmd-${i}`)
  writeBrowserStorage('recent-commands', longCommands, storage)
  assert.equal(readBrowserStorage('recent-commands', storage).length, MAX_RECENT_COMMANDS_ITEMS)

  writeBrowserStorage(
    'cache-summary',
    {
      totalSize: 4096,
      quotaBytes: 0,
      audioSize: 2048,
      audioCount: 2,
      legacySize: 0,
      legacyCount: 0,
      trackCount: 2,
      coverCount: 2,
      lyricCount: 1,
      commentTrackCount: 1,
      urlCount: 3,
      updatedAt: 1_700_000_000_000,
    },
    storage
  )
  const summary = readBrowserStorage('cache-summary', storage)
  assert.ok(summary)
  assert.equal(summary.totalSize, 4096)
  assert.equal(summary.quotaBytes, DEFAULT_CACHE_QUOTA_BYTES)
  assert.equal(summary.urlCount, 3)

  assert.equal(removeBrowserStorage('cache-summary', storage), true)
  assert.equal(readBrowserStorage('cache-summary', storage), null)
})

test('recovers safely from corrupt JSON, wrong value shapes, and throwing storage', () => {
  const corrupt = createMemoryStorage({
    [BROWSER_STORAGE_KEYS['skin-id']]: '{corrupt',
    [BROWSER_STORAGE_KEYS['media-device-id']]: JSON.stringify(42),
    [BROWSER_STORAGE_KEYS['search-history']]: JSON.stringify({ not: 'array' }),
    [BROWSER_STORAGE_KEYS['recent-commands']]: JSON.stringify(['ok', 123, null, 'cmd']),
    [BROWSER_STORAGE_KEYS['cache-summary']]: JSON.stringify({ totalSize: -100, audioCount: 'bad', updatedAt: 999 }),
  })

  assert.equal(readBrowserStorage('skin-id', corrupt), null)
  assert.equal(readBrowserStorage('media-device-id', corrupt), 'default')
  assert.deepEqual(readBrowserStorage('search-history', corrupt), [])
  assert.deepEqual(readBrowserStorage('recent-commands', corrupt), ['ok', 'cmd'])
  const sanitized = readBrowserStorage('cache-summary', corrupt)
  assert.ok(sanitized)
  assert.equal(sanitized.totalSize, 0)
  assert.equal(sanitized.audioCount, 0)
  assert.equal(sanitized.quotaBytes, DEFAULT_CACHE_QUOTA_BYTES)
  assert.equal(sanitized.updatedAt, 999)

  const throwingStorage: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
    removeItem: () => {
      throw new Error('SecurityError')
    },
  }
  assert.equal(readBrowserStorage('skin-id', throwingStorage), null)
  assert.equal(readBrowserStorage('media-device-id', throwingStorage), 'default')
  assert.equal(writeBrowserStorage('skin-id', 'midnight_vinyl', throwingStorage), false)
  assert.equal(removeBrowserStorage('skin-id', throwingStorage), false)
  assert.deepEqual(purgeLegacyBrowserStorage(throwingStorage), [])
})

test('purgeLegacyBrowserStorage removes all legacy/dead keys while preserving koda:v1:* and unrelated keys', () => {
  const initial: Record<string, string> = {
    [BROWSER_STORAGE_KEYS['skin-id']]: JSON.stringify('koda_aurora_night'),
    [BROWSER_STORAGE_KEYS['search-history']]: JSON.stringify(['周杰伦']),
    'third-party-key': 'keep-me',
    'any-listen.extra-legacy': 'remove-me',
    'koda.old-setting': 'remove-me',
    'koda:v0:obsolete': 'remove-me',
  }
  for (const legacyKey of LEGACY_BROWSER_STORAGE_KEYS) {
    initial[legacyKey] = 'legacy-value'
  }

  const storage = createMemoryStorage(initial)
  const removed = purgeLegacyBrowserStorage(storage)

  for (const legacyKey of LEGACY_BROWSER_STORAGE_KEYS) {
    assert.ok(removed.includes(legacyKey), `Expected ${legacyKey} to be purged`)
    assert.equal(storage.getItem(legacyKey), null)
  }
  assert.equal(storage.getItem('any-listen.extra-legacy'), null)
  assert.equal(storage.getItem('koda.old-setting'), null)
  assert.equal(storage.getItem('koda:v0:obsolete'), null)

  // Current versioned keys and unrelated keys remain untouched
  assert.equal(readBrowserStorage('skin-id', storage), 'koda_aurora_night')
  assert.deepEqual(readBrowserStorage('search-history', storage), ['周杰伦'])
  assert.equal(storage.getItem('third-party-key'), 'keep-me')
})

test('purgeLegacyBrowserStorage runs once against default globalThis.localStorage', () => {
  const original = globalThis.localStorage
  const backing = createMemoryStorage({
    search_history: JSON.stringify(['old']),
    'any-listen.skin-id': 'midnight_vinyl',
  })
  resetLegacyPurgeGuardForTesting()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: backing })
  try {
    const first = purgeLegacyBrowserStorage()
    assert.ok(first.includes('search_history'))
    assert.ok(first.includes('any-listen.skin-id'))

    // Re-inserting a legacy key should NOT be purged again until guard resets (one-shot)
    backing.setItem('search_history', JSON.stringify(['readded']))
    const second = purgeLegacyBrowserStorage()
    assert.deepEqual(second, [])
    assert.equal(backing.getItem('search_history'), JSON.stringify(['readded']))
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
    resetLegacyPurgeGuardForTesting()
  }
})
