import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlayerErrorPolicy } from './errorPolicy.ts'

test('invalid URL refreshes exactly twice, then auto-skips when enabled', () => {
  const policy = createPlayerErrorPolicy(2)
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: true }), 'refresh')
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: true }), 'refresh')
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: true }), 'skip-delay')
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: false }), 'none')
})

test('non-playing and code 1 errors never refresh or skip', () => {
  const policy = createPlayerErrorPolicy(2)
  assert.equal(policy.onError({ trackId: 'a', code: 1, playing: true, autoSkip: true }), 'none')
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: false, autoSkip: true }), 'none')
})

test('changing tracks invalidates pending delayed skip and resets refresh count', () => {
  const policy = createPlayerErrorPolicy(2)
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: true }), 'refresh')
  assert.equal(policy.onError({ trackId: 'a', code: 3, playing: true, autoSkip: true }), 'refresh')
  policy.trackChanged('b')
  assert.equal(policy.onError({ trackId: 'b', code: 3, playing: true, autoSkip: true }), 'refresh')
  assert.equal(policy.acceptDelayedSkip('a'), false)
  assert.equal(policy.acceptDelayedSkip('b'), true)
})
