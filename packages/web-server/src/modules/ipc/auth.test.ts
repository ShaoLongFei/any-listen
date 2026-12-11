import assert from 'node:assert/strict'
import test from 'node:test'

import { selectAuthPath } from './pairingPolicy.ts'

test('unconfigured administrator password rejects new pairing', () => {
  assert.equal(selectAuthPath('', true), 'reject')
})

test('configured password selects pairing verification, not automatic authorization', () => {
  assert.equal(selectAuthPath('configured-password', true), 'pairing')
})

test('existing credentials still require token verification in either configuration', () => {
  for (const password of ['', 'configured-password']) assert.equal(selectAuthPath(password, false), 'token')
})
