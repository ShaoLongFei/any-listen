import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import createJamesDspModule from './jamesdsp-wasm.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const wasmPath = path.join(dir, 'jamesdsp-wasm.wasm')

const loadModule = async () => {
  const bytes = fs.readFileSync(wasmPath)
  const wasmModule = await WebAssembly.compile(bytes)
  return createJamesDspModule({
    instantiateWasm(imports, receiveInstance) {
      void WebAssembly.instantiate(wasmModule, imports).then((inst) => {
        receiveInstance(inst, wasmModule)
      })
      return {}
    },
  })
}

test('JamesDSP WASM processes stereo PCM cleanly across all DSP modules without NaN or clipping', async () => {
  const mod = await loadModule()
  const sampleRate = 48000
  const blockSize = 128
  const ctx = mod._al_jdsp_create(sampleRate, blockSize)
  assert.ok(ctx > 0, 'al_jdsp_create must return a valid pointer')

  const freqsPtr = mod._malloc(15 * 8)
  const gainsPtr = mod._malloc(15 * 8)
  const leftPtr = mod._malloc(blockSize * 4)
  const rightPtr = mod._malloc(blockSize * 4)

  try {
    mod._al_jdsp_set_enabled(ctx, 1)
    mod._al_jdsp_set_limiter(ctx, -0.5, 80.0)

    const freqs15 = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000]
    const gains15 = [6, 5, 4, 2, 0, -2, -1, 0, 2, 3, 4, 5, 4, 3, 2]
    mod.HEAPF64.set(freqs15, freqsPtr >> 3)
    mod.HEAPF64.set(gains15, gainsPtr >> 3)

    mod._al_jdsp_set_eq(ctx, 1, freqsPtr, gainsPtr)
    mod._al_jdsp_set_bass_boost(ctx, 1, 8.0)
    mod._al_jdsp_set_stereo_wide(ctx, 1, 0.7)
    mod._al_jdsp_set_crossfeed(ctx, 1, 2)
    mod._al_jdsp_set_reverb(ctx, 1, 5)
    mod._al_jdsp_set_tube(ctx, 1, 4.0)
    mod._al_jdsp_set_post_gain(ctx, 2.0)

    // Load a decaying stereo IR into Convolver1D
    const irFrames = 256
    const irPtr = mod._malloc(irFrames * 2 * 4)
    const ir = new Float32Array(irFrames * 2)
    ir[0] = 0.85
    ir[1] = 0.85
    ir[40] = 0.2
    ir[41] = 0.18
    mod.HEAPF32.set(ir, irPtr >> 2)
    const irRc = mod._al_jdsp_load_ir(ctx, irPtr, 2, irFrames)
    mod._free(irPtr)
    assert.ok(irRc >= 0, 'Convolver1D IR load should succeed')
    mod._al_jdsp_set_convolver_enabled(ctx, 1)

    let dryEnergy = 0
    let wetEnergy = 0
    let diffEnergy = 0
    let maxAbs = 0

    for (let b = 0; b < 48; b++) {
      const inL = new Float32Array(blockSize)
      const inR = new Float32Array(blockSize)
      for (let i = 0; i < blockSize; i++) {
        const t = (b * blockSize + i) / sampleRate
        inL[i] = 0.25 * Math.sin(2 * Math.PI * 110 * t) + 0.15 * Math.sin(2 * Math.PI * 880 * t)
        inR[i] = 0.25 * Math.sin(2 * Math.PI * 110 * t) + 0.15 * Math.cos(2 * Math.PI * 1320 * t)
        dryEnergy += inL[i] * inL[i] + inR[i] * inR[i]
      }
      mod.HEAPF32.set(inL, leftPtr >> 2)
      mod.HEAPF32.set(inR, rightPtr >> 2)
      mod._al_jdsp_process_float_planar(ctx, leftPtr, rightPtr, blockSize)

      const outL = mod.HEAPF32.subarray(leftPtr >> 2, (leftPtr >> 2) + blockSize)
      const outR = mod.HEAPF32.subarray(rightPtr >> 2, (rightPtr >> 2) + blockSize)
      for (let i = 0; i < blockSize; i++) {
        assert.ok(Number.isFinite(outL[i]) && Number.isFinite(outR[i]), 'Output sample must be finite')
        maxAbs = Math.max(maxAbs, Math.abs(outL[i]), Math.abs(outR[i]))
        wetEnergy += outL[i] * outL[i] + outR[i] * outR[i]
        diffEnergy += (outL[i] - inL[i]) ** 2 + (outR[i] - inR[i]) ** 2
      }
    }

    assert.ok(dryEnergy > 0.1)
    assert.ok(wetEnergy > 0.05, `Expected audible wet energy, got ${wetEnergy}`)
    assert.ok(diffEnergy > 0.05, `Expected DSP to transform audio, got diff=${diffEnergy}`)
    assert.ok(maxAbs <= 1.05, `Limiter should prevent clipping, got maxAbs=${maxAbs}`)
  } finally {
    mod._free(leftPtr)
    mod._free(rightPtr)
    mod._free(freqsPtr)
    mod._free(gainsPtr)
    mod._al_jdsp_destroy(ctx)
  }
})

test('JamesDSP WASM bypasses bit-exact when master switch is disabled', async () => {
  const mod = await loadModule()
  const blockSize = 128
  const ctx = mod._al_jdsp_create(48000, blockSize)
  const leftPtr = mod._malloc(blockSize * 4)
  const rightPtr = mod._malloc(blockSize * 4)

  try {
    mod._al_jdsp_set_enabled(ctx, 0)
    mod._al_jdsp_set_bass_boost(ctx, 1, 12.0)

    const inL = new Float32Array(blockSize).map((_, i) => Math.sin(i * 0.1) * 0.3)
    const inR = new Float32Array(blockSize).map((_, i) => Math.cos(i * 0.1) * 0.3)
    mod.HEAPF32.set(inL, leftPtr >> 2)
    mod.HEAPF32.set(inR, rightPtr >> 2)
    mod._al_jdsp_process_float_planar(ctx, leftPtr, rightPtr, blockSize)

    const outL = mod.HEAPF32.subarray(leftPtr >> 2, (leftPtr >> 2) + blockSize)
    const outR = mod.HEAPF32.subarray(rightPtr >> 2, (rightPtr >> 2) + blockSize)
    for (let i = 0; i < blockSize; i++) {
      assert.equal(outL[i], inL[i])
      assert.equal(outR[i], inR[i])
    }
  } finally {
    mod._free(leftPtr)
    mod._free(rightPtr)
    mod._al_jdsp_destroy(ctx)
  }
})
