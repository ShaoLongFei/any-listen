import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkGeneratedConstants, renderDartConstants, renderTsConstants, syncGeneratedConstants } from './sync-constants.mjs'

const contractsDir = path.dirname(fileURLToPath(import.meta.url))
const constantsPath = path.join(contractsDir, 'constants.json')
const tsGeneratedRel = 'packages/shared/app/contracts/generatedConstants.ts'
const dartGeneratedRel = 'packages/mobile/lib/core/contracts/generated_constants.dart'

test('generated TS and Dart contract constants are in sync with constants.json', () => {
  const result = checkGeneratedConstants()
  assert.equal(result.ok, true, `stale files: ${result.stale.join(', ')}`)
  assert.deepEqual(result.stale, [])
})

test('renderTsConstants and renderDartConstants reflect tampered values so --check cannot false-pass', () => {
  const raw = fs.readFileSync(constantsPath, 'utf8')
  const original = JSON.parse(raw)
  const mutated = structuredClone(original)
  mutated.audioValidation.defaultMinBytesPerSec = 9999

  assert.notEqual(renderTsConstants(mutated), renderTsConstants(original))
  assert.notEqual(renderDartConstants(mutated), renderDartConstants(original))
  assert.match(renderTsConstants(mutated), /defaultMinBytesPerSec:\s*9999/)
  assert.match(renderDartConstants(mutated), /defaultMinBytesPerSec\s*=\s*9999/)

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'any-listen-contracts-'))
  try {
    const tempConstantsDir = path.join(tempRoot, 'packages/shared/contracts')
    fs.mkdirSync(tempConstantsDir, { recursive: true })
    fs.writeFileSync(path.join(tempConstantsDir, 'constants.json'), raw, 'utf8')

    syncGeneratedConstants(tempRoot)
    assert.deepEqual(checkGeneratedConstants(tempRoot), { ok: true, stale: [] })

    const tempTsPath = path.join(tempRoot, tsGeneratedRel)
    fs.writeFileSync(tempTsPath, fs.readFileSync(tempTsPath, 'utf8').replace('6500', '9999'), 'utf8')
    const tsStale = checkGeneratedConstants(tempRoot)
    assert.equal(tsStale.ok, false)
    assert.deepEqual(tsStale.stale, [tsGeneratedRel])

    const tempDartPath = path.join(tempRoot, dartGeneratedRel)
    fs.writeFileSync(tempDartPath, fs.readFileSync(tempDartPath, 'utf8').replace('6500', '9999'), 'utf8')
    const bothStale = checkGeneratedConstants(tempRoot)
    assert.equal(bothStale.ok, false)
    assert.deepEqual(bothStale.stale, [tsGeneratedRel, dartGeneratedRel])
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})
