import assert from 'node:assert/strict'
import test from 'node:test'
import { maxIsolateContexts } from './isolateLimits.ts'

test('only bundled LX loader receives the expanded source-isolate budget', () => {
  assert.equal(maxIsolateContexts(true), 17)
  assert.equal(maxIsolateContexts('lx-api-source-loader'), 5)
  assert.equal(maxIsolateContexts('third-party-extension'), 5)
})
