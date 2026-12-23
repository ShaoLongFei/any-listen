import wasmUrl from './jamesdsp-wasm.wasm?url'

let compiledModulePromise: Promise<WebAssembly.Module> | null = null

const fetchBinary = (url: string): Promise<ArrayBuffer> => {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.open('GET', url, true)
    req.responseType = 'arraybuffer'
    req.onload = () => {
      if (req.status === 0 || (req.status >= 200 && req.status < 300)) {
        resolve(req.response as ArrayBuffer)
      } else {
        reject(new Error(`Failed to load JamesDSP WASM: HTTP ${req.status}`))
      }
    }
    req.onerror = () => {
      reject(new Error('Network error loading JamesDSP WASM'))
    }
    req.send()
  })
}

export const loadJamesDspWasmModule = (): Promise<WebAssembly.Module> => {
  if (!compiledModulePromise) {
    compiledModulePromise = fetchBinary(wasmUrl)
      .then((bytes) => WebAssembly.compile(bytes))
      .catch((err) => {
        compiledModulePromise = null
        throw err
      })
  }
  return compiledModulePromise
}

/**
 * Converts a decoded Web Audio IR AudioBuffer into a stereo interleaved Float32Array
 * with dry/wet balance baked into the impulse response via linear convolution identity:
 * (dry * delta + wet * IR) * x == dry * x + wet * conv(x, IR)
 */
export const buildMixedIrBuffer = (
  buffer: AudioBuffer,
  dryGain: number,
  wetGain: number
): { interleaved: Float32Array; channels: number; frames: number } => {
  const frames = Math.max(1, buffer.length)
  const ch0 = buffer.getChannelData(0)
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0
  const safeDry = Number.isFinite(dryGain) ? Math.max(0, Math.min(5, dryGain)) : 1
  const safeWet = Number.isFinite(wetGain) ? Math.max(0, Math.min(5, wetGain)) : 0

  // Prevent runaway RMS when both dry and wet are pushed high; JamesDSP JLimiter protects peaks too
  const norm = Math.max(1, safeDry + safeWet * 0.5)
  const dry = safeDry / norm
  const wet = safeWet / norm

  const interleaved = new Float32Array(frames * 2)
  for (let i = 0; i < frames; i++) {
    interleaved[i * 2] = ch0[i] * wet
    interleaved[i * 2 + 1] = ch1[i] * wet
  }
  interleaved[0] += dry
  interleaved[1] += dry
  return { interleaved, channels: 2, frames }
}
