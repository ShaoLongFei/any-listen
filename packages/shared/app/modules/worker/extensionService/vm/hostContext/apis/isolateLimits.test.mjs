import assert from 'node:assert/strict'
import test from 'node:test'
import { maxIsolateContexts } from './isolateLimits.ts'

test('only the bundled LX source loader gets the source pool budget', () => {
  assert.equal(maxIsolateContexts(true), 17)
  assert.equal(maxIsolateContexts('lx-api-source-loader'), 5)
  assert.equal(maxIsolateContexts('other'), 5)
})
