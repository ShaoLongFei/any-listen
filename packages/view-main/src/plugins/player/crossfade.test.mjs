import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { equalPowerGains } from './crossfade.ts'

test('equalPowerGains follows equal-power sin/cos curve without mid-transition loudness dip', () => {
  const start = equalPowerGains(0, 0.8)
  assert.ok(Math.abs(start.outgoing - 0.8) < 1e-6)
  assert.ok(Math.abs(start.incoming - 0) < 1e-6)

  const mid = equalPowerGains(0.5, 1)
  // At p=0.5, cos(pi/4)^2 + sin(pi/4)^2 = 1 (equal power)
  assert.ok(Math.abs(mid.outgoing ** 2 + mid.incoming ** 2 - 1) < 1e-6)
  assert.ok(mid.outgoing > 0.7 && mid.incoming > 0.7)

  const end = equalPowerGains(1, 0.8)
  assert.ok(Math.abs(end.outgoing) < 1e-6)
  assert.ok(Math.abs(end.incoming - 0.8) < 1e-6)
})

test('equalPowerGains clamps out-of-range progress and baseVolume safely', () => {
  assert.deepEqual(equalPowerGains(-0.5, 1.5), { outgoing: 1, incoming: 0 })
  assert.equal(equalPowerGains(2, 0.5).incoming, 0.5)
  assert.equal(equalPowerGains(Number.NaN, 0.6).outgoing, 0.6)
})

test('OLAProcessor keeps processing active mono audio past nbOverlaps2x hops and duplicates to stereo', async () => {
  class StubAudioWorkletProcessor {
    constructor() {
      this.port = { onmessage: null }
    }
  }
  const prevBase = globalThis.AudioWorkletProcessor
  globalThis.AudioWorkletProcessor = StubAudioWorkletProcessor
  try {
    const { default: OLAProcessor } = await import('./pitch-shifter/ola-processor.js')
    let olaCalls = 0
    class PassthroughOLA extends OLAProcessor {
      processOLA(inputs, outputs) {
        olaCalls++
        for (let ch = 0; ch < outputs[0].length; ch++) {
          outputs[0][ch].set(inputs[0][ch])
        }
      }
    }
    const proc = new PassthroughOLA({
      numberOfInputs: 1,
      numberOfOutputs: 1,
      processorOptions: { blockSize: 512 },
    })

    const monoBlock = new Float32Array(128).fill(0.5)
    // Run well past nbOverlaps2x (8 hops for blockSize=512) -> must NOT cut to silence
    for (let i = 0; i < 20; i++) {
      const outL = new Float32Array(128)
      const outR = new Float32Array(128)
      const keepAlive = proc.process([[monoBlock]], [[outL, outR]], {})
      assert.equal(keepAlive, true)
      if (i === 19) {
        assert.ok(outL.some((v) => v !== 0), 'left channel must stay non-silent for mono audio')
        assert.ok(outR.some((v) => v !== 0), 'right channel must stay non-silent for mono audio')
      }
    }
    assert.equal(olaCalls, 20)

    // Posting dispose message stops processor cleanly
    proc.port.onmessage({ data: { type: 'dispose' } })
    assert.equal(proc.process([[monoBlock]], [[new Float32Array(128), new Float32Array(128)]], {}), false)
  } finally {
    if (prevBase === undefined) delete globalThis.AudioWorkletProcessor
    else globalThis.AudioWorkletProcessor = prevBase
  }
})

test('player plugin cancels standby on setPause/non-handoff crossfade end and detaches audioContext before closing', async () => {
  const src = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
  assert.match(
    src,
    /export const setPause = \(\) => \{\s*cancelCrossfade\(false\)\s*activeAudio\(\)\?\.pause\(\)/,
    'setPause must always cancel crossfade so completing standby deck cannot leak ghost audio'
  )
  assert.match(
    src,
    /if \(crossfadeState === state\) \{\s*(?:\/\/[^\n]*\n\s*)*cancelCrossfade\(false\)/,
    'advance() must cancel crossfade if onComplete did not hand off via setResource()'
  )
  assert.match(
    src,
    /const ctxToClose = audioContext\s*audioContext = null/,
    'releasePlayer() must clear audioContext synchronously before awaiting ctxToClose.close()'
  )
  assert.match(
    src,
    /pitchShifterNode\.port\.postMessage\(\{ type: 'dispose' \}\)/,
    'releasePlayer() must signal pitchShifterNode worklet to stop'
  )
})
