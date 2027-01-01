import assert from 'node:assert/strict'
import test from 'node:test'

import { readWebSkinId, WEB_SKIN_STORAGE_KEY, writeWebSkinId } from './skinStorage'

const createMemoryStorage = (initial: Record<string, string> = {}) => {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('writes and reads versioned koda:v1:skin-id cleanly', () => {
  assert.equal(WEB_SKIN_STORAGE_KEY, 'koda:v1:skin-id')
  const storage = createMemoryStorage()
  writeWebSkinId(storage, 'midnight_vinyl')
  assert.equal(readWebSkinId(storage), 'midnight_vinyl')
  assert.equal(storage.dump()[WEB_SKIN_STORAGE_KEY], JSON.stringify('midnight_vinyl'))
})

test('returns null when key is missing or contains corrupt JSON', () => {
  assert.equal(readWebSkinId(createMemoryStorage()), null)
  assert.equal(readWebSkinId(createMemoryStorage({ [WEB_SKIN_STORAGE_KEY]: '{not-valid' })), null)
  assert.equal(readWebSkinId(createMemoryStorage({ [WEB_SKIN_STORAGE_KEY]: JSON.stringify(123) })), null)
})

test('ignores legacy skin keys without migrating them', () => {
  const storage = createMemoryStorage({
    'koda.skin-id': 'midnight_vinyl',
    'any-listen.skin-id': 'ip_ghibli_summer',
  })
  assert.equal(readWebSkinId(storage), null)
})

test('tolerates null storage and SecurityError/QuotaExceededError without throwing', () => {
  assert.equal(readWebSkinId(null), null)
  const throwingStorage = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }
  assert.equal(readWebSkinId(throwingStorage), null)
  assert.doesNotThrow(() => writeWebSkinId(throwingStorage, 'midnight_vinyl'))
})
