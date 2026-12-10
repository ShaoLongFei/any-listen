import assert from 'node:assert/strict'
import test from 'node:test'
import { extensionReady, markExtensionReady, resetExtensionReady } from './readiness.ts'

test('resource consumers wait until the post-publish readiness boundary', async () => {
  resetExtensionReady()
  let settled = false
  const pending = extensionReady().then(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  markExtensionReady()
  await pending
  assert.equal(settled, true)
})
