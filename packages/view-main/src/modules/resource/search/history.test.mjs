import test from 'node:test'
import assert from 'node:assert/strict'
import { clearHistory, nextHistory, readHistory, removeHistoryItem, SEARCH_HISTORY_KEY, writeHistory } from './history.ts'

test('uses versioned koda:v1:search-history key', () => {
  assert.equal(SEARCH_HISTORY_KEY, 'koda:v1:search-history')
})

test('nextHistory promotes duplicates and limits ten entries', () => {
  assert.deepEqual(nextHistory(['甲', '乙'], ' 乙 '), ['乙', '甲'])
  assert.equal(nextHistory(Array.from({ length: 12 }, (_, i) => String(i)), 'new').length, 10)
})

test('nextHistory ignores blank and command submissions', () => {
  const previous = ['甲', '乙']
  assert.deepEqual(nextHistory(previous, '  '), previous)
  assert.deepEqual(nextHistory(previous, '> play'), previous)
})

test('readHistory handles malformed JSON and non-arrays', () => {
  const original = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '{bad' } })
  assert.deepEqual(readHistory(), [])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => JSON.stringify({ value: 'x' }) } })
  assert.deepEqual(readHistory(), [])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
})

test('read and write history round-trip through versioned storage key and tolerate rejection', () => {
  const original = globalThis.localStorage
  const store = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v) },
    },
  })
  writeHistory(['甲', '乙'])
  assert.equal(store.has('koda:v1:search-history'), true)
  assert.deepEqual(readHistory(), ['甲', '乙'])

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    },
  })
  assert.deepEqual(readHistory(), [])
  assert.doesNotThrow(() => writeHistory(['甲']))
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
})

test('management helpers remove one item and clear all', () => {
  assert.deepEqual(removeHistoryItem(['甲', '乙', '甲'], '甲'), ['乙'])
  assert.deepEqual(clearHistory(), [])
})
