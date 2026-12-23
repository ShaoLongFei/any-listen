/* eslint-disable */
import createJamesDspModule from './jamesdsp-wasm.js'

const EQ_FREQS_15 = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000]
const BLOCK_SIZE = 128

class JamesDspProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.mod = null
    this.ctx = 0
    this.ready = false
    this.disposed = false
    this.enabled = false
    this.leftPtr = 0
    this.rightPtr = 0
    this.freqsPtr = 0
    this.gainsPtr = 0
    this.pendingConfig = options?.processorOptions?.initialState ?? null
    this.pendingIr = null

    this.port.onmessage = (event) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object') return
      switch (msg.type) {
        case 'config':
          this.pendingConfig = msg.config
          if (this.ready) this._applyConfig(msg.config)
          break
        case 'loadIr':
          this.pendingIr = msg
          if (this.ready) this._applyIr(msg)
          break
        case 'clearIr':
          this.pendingIr = null
          if (this.ready && this.ctx) {
            this.mod._al_jdsp_set_convolver_enabled(this.ctx, 0)
          }
          break
        case 'dispose':
          this._dispose()
          break
      }
    }

    const wasmModule = options?.processorOptions?.wasmModule
    const wasmBinary = options?.processorOptions?.wasmBinary
    void this._initWasm(wasmModule, wasmBinary)
  }

  async _initWasm(wasmModule, wasmBinary) {
    let instantiateError = null
    try {
      const mod = await new Promise((resolve, reject) => {
        createJamesDspModule({
          instantiateWasm(imports, receiveInstance) {
            const promise = wasmModule
              ? WebAssembly.instantiate(wasmModule, imports).then((inst) => ({ instance: inst, module: wasmModule }))
              : WebAssembly.instantiate(wasmBinary, imports)
            promise
              .then((result) => {
                receiveInstance(result.instance, result.module)
              })
              .catch((err) => {
                instantiateError = err
                reject(err)
              })
            return {}
          },
        }).then(resolve, reject)
      })
      if (instantiateError) throw instantiateError

      if (this.disposed) return

      this.mod = mod
      const sr = typeof sampleRate === 'number' && sampleRate >= 8000 ? sampleRate : 48000
      this.ctx = mod._al_jdsp_create(sr, BLOCK_SIZE)
      if (!this.ctx) {
        this.port.postMessage({ type: 'error', message: 'al_jdsp_create returned null' })
        return
      }

      this.leftPtr = mod._malloc(BLOCK_SIZE * 4)
      this.rightPtr = mod._malloc(BLOCK_SIZE * 4)
      this.freqsPtr = mod._malloc(15 * 8)
      this.gainsPtr = mod._malloc(15 * 8)
      if (!this.leftPtr || !this.rightPtr || !this.freqsPtr || !this.gainsPtr) {
        this._dispose()
        this.port.postMessage({ type: 'error', message: 'WASM heap allocation failed' })
        return
      }

      mod.HEAPF64.set(EQ_FREQS_15, this.freqsPtr >> 3)
      mod._al_jdsp_set_limiter(this.ctx, -0.5, 80.0)

      this.ready = true
      if (this.pendingConfig) this._applyConfig(this.pendingConfig)
      if (this.pendingIr) this._applyIr(this.pendingIr)
      this.port.postMessage({ type: 'ready', sampleRate: sr })
    } catch (err) {
      console.error('[JamesDSP Worklet] init failed:', err)
      this.port.postMessage({ type: 'error', message: String(err) })
    }
  }

  _applyConfig(cfg) {
    if (!this.ready || !this.ctx || !cfg) return
    const mod = this.mod
    const ctx = this.ctx

    this.enabled = Boolean(cfg.enabled)
    mod._al_jdsp_set_enabled(ctx, this.enabled ? 1 : 0)

    const gains15 = Array.isArray(cfg.eqGains15) && cfg.eqGains15.length === 15
      ? cfg.eqGains15
      : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    mod.HEAPF64.set(EQ_FREQS_15, this.freqsPtr >> 3)
    mod.HEAPF64.set(gains15, this.gainsPtr >> 3)
    mod._al_jdsp_set_eq(ctx, cfg.eqEnabled ? 1 : 0, this.freqsPtr, this.gainsPtr)

    const bass = Number(cfg.bassGainDb) || 0
    mod._al_jdsp_set_bass_boost(ctx, bass > 0.05 ? 1 : 0, bass)

    const stereo = (Number(cfg.stereoLevel) || 0) / 100
    mod._al_jdsp_set_stereo_wide(ctx, stereo > 0.01 ? 1 : 0, stereo)

    const cfMode = typeof cfg.crossfeedMode === 'number' ? cfg.crossfeedMode : -1
    mod._al_jdsp_set_crossfeed(ctx, cfMode >= 0 ? 1 : 0, cfMode >= 0 ? cfMode : 0)

    const reverb = typeof cfg.reverbPreset === 'number' ? cfg.reverbPreset : -1
    mod._al_jdsp_set_reverb(ctx, reverb >= 0 ? 1 : 0, reverb >= 0 ? reverb : 0)

    const tube = Number(cfg.tubeDriveDb) || 0
    mod._al_jdsp_set_tube(ctx, tube > 0.05 ? 1 : 0, tube)

    const postGain = Number(cfg.postGainDb) || 0
    mod._al_jdsp_set_post_gain(ctx, postGain)

    mod._al_jdsp_set_convolver_enabled(ctx, cfg.convolverEnabled ? 1 : 0)
  }

  _applyIr(msg) {
    if (!this.ready || !this.ctx || !msg?.interleaved) return
    const mod = this.mod
    const ir = msg.interleaved instanceof Float32Array ? msg.interleaved : new Float32Array(msg.interleaved)
    const channels = msg.channels || 2
    const frames = msg.frames || Math.floor(ir.length / channels)
    if (frames <= 0) return

    const irPtr = mod._malloc(ir.length * 4)
    if (!irPtr) return
    try {
      mod.HEAPF32.set(ir, irPtr >> 2)
      mod._al_jdsp_load_ir(this.ctx, irPtr, channels, frames)
      mod._al_jdsp_set_convolver_enabled(this.ctx, msg.enabled ? 1 : 0)
    } finally {
      mod._free(irPtr)
    }
  }

  _dispose() {
    this.disposed = true
    this.ready = false
    this.enabled = false
    if (this.mod) {
      if (this.leftPtr) this.mod._free(this.leftPtr)
      if (this.rightPtr) this.mod._free(this.rightPtr)
      if (this.freqsPtr) this.mod._free(this.freqsPtr)
      if (this.gainsPtr) this.mod._free(this.gainsPtr)
      if (this.ctx) this.mod._al_jdsp_destroy(this.ctx)
    }
    this.leftPtr = 0
    this.rightPtr = 0
    this.freqsPtr = 0
    this.gainsPtr = 0
    this.ctx = 0
    this.mod = null
  }

  process(inputs, outputs) {
    if (this.disposed) return false
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length === 0) return true

    const outL = output[0]
    const outR = output.length > 1 ? output[1] : null
    const frames = outL.length

    if (!input || input.length === 0) {
      outL.fill(0)
      if (outR) outR.fill(0)
      return true
    }

    const inL = input[0]
    const inR = input.length > 1 ? input[1] : inL

    if (!this.ready || !this.ctx || !this.enabled || frames !== BLOCK_SIZE) {
      outL.set(inL)
      if (outR) outR.set(inR)
      return true
    }

    const mod = this.mod
    const leftIdx = this.leftPtr >> 2
    const rightIdx = this.rightPtr >> 2

    mod.HEAPF32.set(inL, leftIdx)
    mod.HEAPF32.set(inR, rightIdx)
    mod._al_jdsp_process_float_planar(this.ctx, this.leftPtr, this.rightPtr, BLOCK_SIZE)

    // Re-read HEAPF32 after WASM call in case memory grew
    const heap = mod.HEAPF32
    outL.set(heap.subarray(leftIdx, leftIdx + BLOCK_SIZE))
    if (outR) {
      outR.set(heap.subarray(rightIdx, rightIdx + BLOCK_SIZE))
    }

    return true
  }
}

globalThis.registerProcessor('jamesdsp-processor', JamesDspProcessor)
