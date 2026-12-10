import assert from 'node:assert/strict'
import { test } from 'node:test'

import { makeWav } from './playback-fixture.mjs'

test('two PCM WAVs join at adjacent non-silent samples of the reference wave', () => {
  const [a, b] = [0, 1].map(makeWav)
  for (const wav of [a, b]) {
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
    assert.equal(wav.readUInt32LE(24), 48000)
    assert.equal(wav.readUInt32LE(40), wav.length - 44)
  }
  const n = (a.length - 44) / 2
  for (const [i, pcm] of [
    [n - 1, a.readInt16LE(a.length - 2)],
    [n, b.readInt16LE(44)],
    [n + 1, b.readInt16LE(46)],
  ]) {
    assert.equal(pcm, Math.round(4096 * Math.cos((2 * Math.PI * 440.0625 * i) / 48000)))
    assert.ok(Math.abs(pcm) > 3000)
  }
})
