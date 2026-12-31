import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LEGACY_WEB_SKIN_STORAGE_KEY,
  WEB_SKIN_STORAGE_KEY,
  readMigratedWebSkinId,
  writeWebSkinId,
} from './skinStorage'

const createMemoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('prefers koda.skin-id when already populated', () => {
  const storage = createMemoryStorage({
    [WEB_SKIN_STORAGE_KEY]: 'midnight_vinyl',
    [LEGACY_WEB_SKIN_STORAGE_KEY]: 'morning_mist',
  })
  assert.equal(readMigratedWebSkinId(storage), 'midnight_vinyl')
  assert.equal(storage.dump()[WEB_SKIN_STORAGE_KEY], 'midnight_vinyl')
})

test('migrates legacy any-listen.skin-id into koda.skin-id when new key is missing', () => {
  const storage = createMemoryStorage({
    [LEGACY_WEB_SKIN_STORAGE_KEY]: 'ip_ghibli_summer',
  })
  assert.equal(readMigratedWebSkinId(storage), 'ip_ghibli_summer')
  assert.equal(storage.dump()[WEB_SKIN_STORAGE_KEY], 'ip_ghibli_summer')
})

test('returns null when neither key exists', () => {
  const storage = createMemoryStorage()
  assert.equal(readMigratedWebSkinId(storage), null)
  assert.deepEqual(storage.dump(), {})
})

test('tolerates null storage and SecurityError/QuotaExceededError without throwing', () => {
  assert.equal(readMigratedWebSkinId(null), null)
  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }
  assert.equal(readMigratedWebSkinId(throwingStorage), null)
  assert.doesNotThrow(() => writeWebSkinId(throwingStorage, 'midnight_vinyl'))
})
