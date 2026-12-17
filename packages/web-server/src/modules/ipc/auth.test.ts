import assert from 'node:assert/strict'
import test from 'node:test'

import { selectAuthPath } from './pairingPolicy.ts'

test('pairing proof always selects passwordless pairing even when password is unset', () => {
  assert.equal(selectAuthPath('', true), 'pairing')
})

test('pairing proof ignores configured server password and selects passwordless pairing', () => {
  assert.equal(selectAuthPath('configured-password', true), 'pairing')
})

test('existing token requests verify token in either password configuration', () => {
  for (const password of ['', 'configured-password']) assert.equal(selectAuthPath(password, false), 'token')
})
