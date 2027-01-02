/* eslint-disable @typescript-eslint/no-unnecessary-condition */

import { buildUrl } from '@koda/web'

import { appState } from '@/modules/app/store/state'
import {
  createWebAudioLoudnessStage,
  DEFAULT_TARGET_LUFS,
  type LoudnessSnapshot,
  type ReplayGainMetadata,
  type WebAudioLoudnessStage,
} from '@/modules/player/audio/loudnessNormalizer'
import { settingState } from '@/modules/setting/store/state'

import { equalPowerGains } from './crossfade'
import {
  DEFAULT_JAMESDSP_CONFIG,
  hasActiveJamesDspEffect,
  interpolate10To15Bands,
  JAMESDSP_CROSSFEED_MODES,
  JAMESDSP_EQ_FREQS_15,
  JAMESDSP_REVERB_PRESETS,
  type JamesDspConfig,
} from './jamesdsp/constants'
import { buildMixedIrBuffer, loadJamesDspWasmModule } from './jamesdsp/loader'

export {
  DEFAULT_JAMESDSP_CONFIG,
  interpolate10To15Bands,
  JAMESDSP_CROSSFEED_MODES,
  JAMESDSP_EQ_FREQS_15,
  JAMESDSP_REVERB_PRESETS,
  type JamesDspConfig,
}

interface ChromeAudioContext extends AudioContext {
  setSinkId?: (sinkId: string) => Promise<void>
}
let decks: [HTMLAudioElement, HTMLAudioElement] | null = null
let activeIdx: 0 | 1 = 0
let audioContext: ChromeAudioContext | null = null
let mediaSources: [MediaElementAudioSourceNode, MediaElementAudioSourceNode] | null = null
let deckGains: [GainNode, GainNode] | null = null
let analyser: AnalyserNode | null = null
let onAutoplayBlockedCb: (() => void) | null = null
let desiredVolume = 1
let desiredMuted = false
let desiredRate = 1
let desiredPreservesPitch = true
let desiredLoop = false
let desiredSinkId = ''
let crossfadeState: {
  src: string
  rafId: number | null
  timerId: ReturnType<typeof setInterval> | null
  startTime: number
  durationMs: number
  completing: boolean
  onComplete?: () => void
} | null = null
const activeAudio = (): HTMLAudioElement | null => decks?.[activeIdx] ?? null
const standbyAudio = (): HTMLAudioElement | null => decks?.[activeIdx === 0 ? 1 : 0] ?? null
const standbyIdx = (): 0 | 1 => (activeIdx === 0 ? 1 : 0)

export const setAutoplayBlockedHandler = (cb: (() => void) | null) => {
  onAutoplayBlockedCb = cb
}

const applyDeckGainLevels = (activeLevel: number, standbyLevel: number) => {
  const active = activeAudio()
  const standby = standbyAudio()
  if (deckGains && gainNode) {
    // Keep <audio>.volume at 1.0 upstream of MediaElementAudioSourceNode so the
    // LUFS loudness meter always sees true track level independent of the volume slider.
    if (active && active.volume !== 1) active.volume = 1
    if (standby && standby.volume !== 1) standby.volume = 1
    deckGains[activeIdx].gain.value = activeLevel
    deckGains[standbyIdx()].gain.value = standbyLevel
    gainNode.gain.value = desiredVolume
    return
  }
  if (active) active.volume = Math.max(0, Math.min(1, activeLevel * desiredVolume))
  if (standby) standby.volume = Math.max(0, Math.min(1, standbyLevel * desiredVolume))
}

const handlePlayPromise = (p: Promise<void> | undefined, el: HTMLAudioElement) => {
  if (!p) return
  void p.catch((err: unknown) => {
    const name = (err as { name?: string } | null)?.name ?? ''
    if (name === 'AbortError') return
    if (name === 'NotAllowedError') {
      if (el === activeAudio()) onAutoplayBlockedCb?.()
      return
    }
    console.warn('Audio play() rejected:', err)
  })
}

export const isCrossfading = () => crossfadeState !== null

/**
 * When the outgoing deck fires `ended` slightly before the crossfade timer hits 1.0,
 * snap the incoming deck to full level and mark `completing = true` so the upcoming
 * `AUDIO_ENDED -> SKIP_NEXT -> setResource(nextUrl)` hands off seamlessly instead of
 * aborting and restarting the incoming track from 0:00.
 */
export const completeCrossfadeIfActive = (): boolean => {
  if (!crossfadeState) return false
  if (crossfadeState.rafId != null) cancelAnimationFrame(crossfadeState.rafId)
  crossfadeState.rafId = null
  if (crossfadeState.timerId != null) clearInterval(crossfadeState.timerId)
  crossfadeState.timerId = null
  crossfadeState.completing = true
  applyDeckGainLevels(0, 1)
  return true
}

export const cancelCrossfade = (resetStandby = true) => {
  if (!crossfadeState) return
  if (crossfadeState.rafId != null) cancelAnimationFrame(crossfadeState.rafId)
  if (crossfadeState.timerId != null) clearInterval(crossfadeState.timerId)
  crossfadeState = null
  applyDeckGainLevels(1, 0)
  const standby = standbyAudio()
  if (resetStandby) {
    clearDeck(standby)
  } else if (standby) {
    standby.pause()
    standby.muted = true
    if (!deckGains) standby.volume = 0
    try {
      if (standby.currentTime > 0) standby.currentTime = 0
    } catch {}
  }
}
// https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext
// https://benzleung.gitbooks.io/web-audio-api-mini-guide/content/chapter5-1.html
export const freqs = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export const freqsPreset = [
  { name: 'pop', hz31: 6, hz62: 5, hz125: -3, hz250: -2, hz500: 5, hz1000: 4, hz2000: -4, hz4000: -3, hz8000: 6, hz16000: 4 },
  { name: 'dance', hz31: 4, hz62: 3, hz125: -4, hz250: -6, hz500: 0, hz1000: 0, hz2000: 3, hz4000: 4, hz8000: 4, hz16000: 5 },
  { name: 'rock', hz31: 7, hz62: 6, hz125: 2, hz250: 1, hz500: -3, hz1000: -4, hz2000: 2, hz4000: 1, hz8000: 4, hz16000: 5 },
  {
    name: 'classical',
    hz31: 6,
    hz62: 7,
    hz125: 1,
    hz250: 2,
    hz500: -1,
    hz1000: 1,
    hz2000: -4,
    hz4000: -6,
    hz8000: -7,
    hz16000: -8,
  },
  { name: 'vocal', hz31: -5, hz62: -6, hz125: -4, hz250: -3, hz500: 3, hz1000: 4, hz2000: 5, hz4000: 4, hz8000: -3, hz16000: -3 },
  { name: 'slow', hz31: 5, hz62: 4, hz125: 2, hz250: 0, hz500: -2, hz1000: 0, hz2000: 3, hz4000: 6, hz8000: 7, hz16000: 8 },
  {
    name: 'electronic',
    hz31: 6,
    hz62: 5,
    hz125: 0,
    hz250: -5,
    hz500: -4,
    hz1000: 0,
    hz2000: 6,
    hz4000: 8,
    hz8000: 8,
    hz16000: 7,
  },
  { name: 'subwoofer', hz31: 8, hz62: 7, hz125: 5, hz250: 4, hz500: 0, hz1000: 0, hz2000: 0, hz4000: 0, hz8000: 0, hz16000: 0 },
  { name: 'soft', hz31: -5, hz62: -5, hz125: -4, hz250: -4, hz500: 3, hz1000: 2, hz2000: 4, hz4000: 4, hz8000: 0, hz16000: 0 },
] as const
export const convolutions = [
  { name: 'telephone', mainGain: 0.0, sendGain: 3.0, source: 'filter-telephone.wav' }, // 电话
  { name: 's2_r4_bd', mainGain: 1.8, sendGain: 0.9, source: 's2_r4_bd.wav' }, // 教堂
  { name: 'bright_hall', mainGain: 0.8, sendGain: 2.4, source: 'bright-hall.wav' },
  { name: 'cinema_diningroom', mainGain: 0.6, sendGain: 2.3, source: 'cinema-diningroom.wav' },
  { name: 'dining_living_true_stereo', mainGain: 0.6, sendGain: 1.8, source: 'dining-living-true-stereo.wav' },
  { name: 'living_bedroom_leveled', mainGain: 0.6, sendGain: 2.1, source: 'living-bedroom-leveled.wav' },
  { name: 'spreader50_65ms', mainGain: 1, sendGain: 2.5, source: 'spreader50-65ms.wav' },
  // { name: 'spreader25_125ms', mainGain: 1, sendGain: 2.5, source: 'spreader25-125ms.wav' },
  // { name: 'backslap', mainGain: 1.8, sendGain: 0.8, source: 'backslap1.wav' },
  { name: 's3_r1_bd', mainGain: 1.8, sendGain: 0.8, source: 's3_r1_bd.wav' },
  { name: 'matrix_1', mainGain: 1.5, sendGain: 0.9, source: 'matrix-reverb1.wav' },
  { name: 'matrix_2', mainGain: 1.3, sendGain: 1, source: 'matrix-reverb2.wav' },
  { name: 'cardiod_35_10_spread', mainGain: 1.8, sendGain: 0.6, source: 'cardiod-35-10-spread.wav' },
  { name: 'tim_omni_35_10_magnetic', mainGain: 1, sendGain: 0.2, source: 'tim-omni-35-10-magnetic.wav' },
  // { name: 'spatialized', mainGain: 1.8, sendGain: 0.8, source: 'spatialized8.wav' },
  // { name: 'zing_long_stereo', mainGain: 0.8, sendGain: 1.8, source: 'zing-long-stereo.wav' },
  { name: 'feedback_spring', mainGain: 1.8, sendGain: 0.8, source: 'feedback-spring.wav' },
  // { name: 'tim_omni_rear_blend', mainGain: 1.8, sendGain: 0.8, source: 'tim-omni-rear-blend.wav' },
] as const
// 半音
// export const semitones = [-1.5, -1, -0.5, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] as const

let gainNode: GainNode | null = null
let loudnessStage: WebAudioLoudnessStage | null = null
let desiredLoudnessNormalization = true
let desiredLoudnessTargetLufs = DEFAULT_TARGET_LUFS
let jamesDspNode: AudioWorkletNode | null = null
let jamesDspLoadStatus: 'none' | 'loading' | 'connected' = 'none'
let jamesDspWorkletAdded = false
let jamesDspCurrentConfig: JamesDspConfig = { ...DEFAULT_JAMESDSP_CONFIG }
let jamesDspPendingIr: {
  buffer: AudioBuffer
  mainGain: number
  sendGain: number
} | null = null
let jamesDspIrDebounceTimer: ReturnType<typeof setTimeout> | null = null
let pitchShifterNode: AudioWorkletNode | null = null
let pitchShifterNodePitchFactor: AudioParam | null = null
let audioDestination: MediaStreamAudioDestinationNode | null = null
let pitchShifterNodeLoadStatus: 'none' | 'loading' | 'unconnect' | 'connected' = 'none'
let pitchShifterNodeTempValue = 1

let audioOutput: HTMLAudioElement | null = null

const setupDeck = (el: HTMLAudioElement) => {
  el.controls = false
  el.autoplay = false
  el.preload = 'auto'
  el.crossOrigin = 'anonymous'
  el.addEventListener('playing', () => {
    if (el !== activeAudio()) return
    if (desiredLoudnessNormalization && !gainNode) {
      initAdvancedAudioFeatures()
    }
    if (audioContext?.state == 'suspended') {
      void audioContext.resume().catch((err) => {
        console.warn('Resume audio context failed:', err)
      })
    }
    loudnessStage?.setMeteringActive(desiredLoudnessNormalization)
  })
  const stopMetering = () => {
    if (el !== activeAudio()) return
    loudnessStage?.setMeteringActive(false)
  }
  el.addEventListener('pause', stopMetering)
  el.addEventListener('ended', stopMetering)
  el.addEventListener('emptied', stopMetering)
  return el
}

const syncAudioProps = (el: HTMLAudioElement) => {
  el.volume = deckGains && gainNode ? 1 : desiredVolume
  el.muted = desiredMuted
  el.defaultPlaybackRate = desiredRate
  el.playbackRate = desiredRate
  el.preservesPitch = desiredPreservesPitch
  el.loop = desiredLoop
  if (gainNode) {
    gainNode.gain.value = desiredVolume
  }
  if (desiredSinkId && !gainNode && 'setSinkId' in el) {
    void (el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId?.(desiredSinkId).catch(() => {})
  }
}

export const createAudio = () => {
  if (decks) return
  decks = [setupDeck(new window.Audio()), setupDeck(new window.Audio())]
  activeIdx = 0
  decks[0].autoplay = true
  audioContext = new window.AudioContext({ latencyHint: 'playback' })
}
export const releasePlayer = async () => {
  if (!decks) return
  clearPrewarm()
  setStop()
  decks = null
  mediaSources = null
  deckGains?.[0].disconnect()
  deckGains?.[1].disconnect()
  deckGains = null

  const ctxToClose = audioContext
  audioContext = null

  if (jamesDspIrDebounceTimer) {
    clearTimeout(jamesDspIrDebounceTimer)
    jamesDspIrDebounceTimer = null
  }
  jamesDspPendingIr = null

  removePitchDeckListeners?.()
  removePitchDeckListeners = null
  isConnected = true

  if (gainNode) {
    if (jamesDspNode) {
      try {
        jamesDspNode.port.postMessage({ type: 'dispose' })
      } catch {}
      jamesDspNode.disconnect()
      jamesDspNode = null
    }
    jamesDspLoadStatus = 'none'
    jamesDspWorkletAdded = false
    analyser?.disconnect()
    analyser = null
    loudnessStage?.dispose()
    loudnessStage = null
    gainNode.disconnect()
    gainNode = null
    if (pitchShifterNode) {
      try {
        pitchShifterNode.port.postMessage({ type: 'dispose' })
      } catch {}
      pitchShifterNode.disconnect()
      pitchShifterNode = null
    }
    pitchShifterNodePitchFactor = null
    pitchShifterNodeLoadStatus = 'none'
    pitchShifterNodeTempValue = 1
  }

  audioDestination = null
  if (audioOutput) {
    audioOutput.srcObject = null
    audioOutput = null
  }

  if (ctxToClose) {
    await ctxToClose.close().catch(() => {})
  }
}

const initAnalyser = () => {
  analyser = audioContext!.createAnalyser()
  analyser.fftSize = 256
}

const initGain = () => {
  gainNode = audioContext!.createGain()
}

const connectAudioOutput = () => {
  if (!audioDestination || !gainNode) return false

  gainNode.disconnect()
  gainNode.connect(audioDestination)
  return true
}

let isConnected = true

const rewireEffectChain = () => {
  if (!analyser || !gainNode) return
  analyser.disconnect()
  pitchShifterNode?.disconnect()
  jamesDspNode?.disconnect()
  try {
    loudnessStage?.output.disconnect()
  } catch {}

  if (!isConnected) return

  let tail: AudioNode = analyser
  if (pitchShifterNode && pitchShifterNodeLoadStatus === 'connected') {
    tail.connect(pitchShifterNode)
    tail = pitchShifterNode
  }
  if (jamesDspNode && jamesDspLoadStatus === 'connected') {
    tail.connect(jamesDspNode)
    tail = jamesDspNode
  }
  if (loudnessStage && desiredLoudnessNormalization) {
    tail.connect(loudnessStage.input)
    tail = loudnessStage.output
  }
  tail.connect(gainNode)
}

const initAdvancedAudioFeatures = () => {
  if (gainNode) return
  if (!decks) throw new Error('audio not defined')
  console.log('init advanced audio features (JamesDSP WASM + LUFS Normalizer)')

  initAnalyser()
  initGain()
  gainNode!.gain.value = desiredVolume
  loudnessStage = createWebAudioLoudnessStage(audioContext!, {
    enabled: desiredLoudnessNormalization,
    targetLufs: desiredLoudnessTargetLufs,
  })
  // source -> deckGain -> analyser -> [pitchShifter] -> [jamesDspNode] -> [loudnessNormalizer + limiter] -> gain (user volume)
  mediaSources = [
    audioContext!.createMediaElementSource(decks[0]),
    audioContext!.createMediaElementSource(decks[1]),
  ]
  deckGains = [audioContext!.createGain(), audioContext!.createGain()]
  deckGains[activeIdx].gain.value = 1
  deckGains[standbyIdx()].gain.value = crossfadeState ? 1 : 0
  decks[0].volume = 1
  decks[1].volume = 1
  mediaSources[0].connect(deckGains[0])
  mediaSources[1].connect(deckGains[1])
  deckGains[0].connect(analyser!)
  deckGains[1].connect(analyser!)
  rewireEffectChain()
  if (!connectAudioOutput()) {
    gainNode!.connect(audioContext!.destination)
  }
  const active = activeAudio()
  if (active && !active.paused && desiredLoudnessNormalization) {
    loudnessStage.setMeteringActive(true)
  }
}

export const setLoudnessNormalization = (enabled: boolean) => {
  desiredLoudnessNormalization = enabled
  if (enabled && decks && !gainNode) {
    initAdvancedAudioFeatures()
  }
  if (loudnessStage) {
    loudnessStage.setEnabled(enabled)
    const active = activeAudio()
    loudnessStage.setMeteringActive(enabled && Boolean(active && !active.paused))
    rewireEffectChain()
  }
}

export const setLoudnessTargetLufs = (targetLufs: number) => {
  desiredLoudnessTargetLufs = targetLufs
  loudnessStage?.setTargetLufs(targetLufs)
}

export const notifyLoudnessTrackChanged = (replayGain?: ReplayGainMetadata | null) => {
  loudnessStage?.onTrackChanged(replayGain ?? null)
}

export const getLoudnessSnapshot = (): LoudnessSnapshot | null => {
  return loudnessStage?.getSnapshot() ?? null
}

const initAudioOutputDestination = () => {
  if (audioOutput) return
  console.log('init audio output destination')
  audioOutput = new Audio()
  audioOutput.controls = false
  audioOutput.autoplay = true
  audioOutput.preload = 'auto'
  audioOutput.crossOrigin = 'anonymous'

  audioOutput.addEventListener('playing', () => {
    if (audioContext?.state == 'suspended') {
      void audioContext.resume().catch((err) => {
        console.error('Resume audio context failed:', err)
        throw err
      })
    }
  })

  audioDestination = audioContext!.createMediaStreamDestination()
  audioOutput.srcObject = audioDestination.stream
  connectAudioOutput()
}
const setAudioOutputDevice = async (deviceId: string) => {
  if (!audioOutput) return
  await audioOutput.setSinkId(deviceId)
}

export const suspendAudioContext = async () => {
  if (audioContext?.state !== 'running') return
  await audioContext.suspend()
  console.log('AudioContext suspended to save CPU')
}

export const getAudioContext = () => {
  return audioContext
}

export const getAnalyser = (): AnalyserNode | null => {
  initAdvancedAudioFeatures()
  return analyser
}

const postIrToJamesDsp = (
  buffer: AudioBuffer,
  mainGain: number,
  sendGain: number,
  enabled: boolean
) => {
  if (!jamesDspNode || jamesDspLoadStatus !== 'connected') return
  const mixed = buildMixedIrBuffer(buffer, mainGain, sendGain)
  jamesDspNode.port.postMessage(
    {
      type: 'loadIr',
      interleaved: mixed.interleaved,
      channels: mixed.channels,
      frames: mixed.frames,
      enabled,
    },
    [mixed.interleaved.buffer]
  )
}

const loadJamesDspNode = () => {
  if (jamesDspLoadStatus !== 'none' || !decks) return
  initAdvancedAudioFeatures()
  if (!audioContext?.audioWorklet) {
    console.warn('AudioWorklet is unavailable in this environment; JamesDSP disabled')
    return
  }
  jamesDspLoadStatus = 'loading'
  const ctxAtStart = audioContext

  void Promise.all([
    loadJamesDspWasmModule(),
    jamesDspWorkletAdded
      ? Promise.resolve()
      : import('./jamesdsp/jamesdsp-worklet?worker&url').then(async ({ default: url }) => {
          await ctxAtStart.audioWorklet.addModule(url)
          jamesDspWorkletAdded = true
        }),
  ])
    .then(([wasmModule]) => {
      if (audioContext !== ctxAtStart || !gainNode) {
        jamesDspLoadStatus = 'none'
        return
      }
      jamesDspNode = new AudioWorkletNode(ctxAtStart, 'jamesdsp-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: {
          wasmModule,
          initialState: jamesDspCurrentConfig,
        },
      })
      jamesDspNode.port.onmessage = (event) => {
        const msg = event.data as { type?: string; message?: string } | null
        if (msg?.type === 'error') {
          console.error('JamesDSP worklet runtime error:', msg.message)
          if (jamesDspNode) {
            try {
              jamesDspNode.port.postMessage({ type: 'dispose' })
            } catch {}
            jamesDspNode.disconnect()
            jamesDspNode = null
          }
          jamesDspLoadStatus = 'none'
          rewireEffectChain()
        }
      }
      jamesDspLoadStatus = 'connected'
      rewireEffectChain()
      // Push latest config & IR in case settings changed while loading
      jamesDspNode.port.postMessage({ type: 'config', config: jamesDspCurrentConfig })
      if (jamesDspPendingIr) {
        postIrToJamesDsp(
          jamesDspPendingIr.buffer,
          jamesDspPendingIr.mainGain,
          jamesDspPendingIr.sendGain,
          jamesDspCurrentConfig.convolverEnabled
        )
      }
      console.log('JamesDSP WASM AudioWorklet connected')
    })
    .catch((err) => {
      console.error('Failed to load JamesDSP WASM AudioWorklet:', err)
      jamesDspLoadStatus = 'none'
    })
}

export const setJamesDspConfig = (config: JamesDspConfig) => {
  jamesDspCurrentConfig = {
    ...config,
    eqGains15: [...config.eqGains15],
  }
  if (jamesDspLoadStatus === 'connected' && jamesDspNode) {
    jamesDspNode.port.postMessage({ type: 'config', config: jamesDspCurrentConfig })
    return
  }
  if (jamesDspLoadStatus === 'none' && hasActiveJamesDspEffect(jamesDspCurrentConfig)) {
    loadJamesDspNode()
  }
}

export const setConvolver = (buffer: AudioBuffer | null, mainGain: number, sendGain: number) => {
  if (jamesDspIrDebounceTimer) {
    clearTimeout(jamesDspIrDebounceTimer)
    jamesDspIrDebounceTimer = null
  }
  if (!buffer) {
    jamesDspPendingIr = null
    jamesDspCurrentConfig = { ...jamesDspCurrentConfig, convolverEnabled: false }
    if (jamesDspLoadStatus === 'connected' && jamesDspNode) {
      jamesDspNode.port.postMessage({ type: 'clearIr' })
    }
    return
  }

  jamesDspPendingIr = { buffer, mainGain, sendGain }
  jamesDspCurrentConfig = { ...jamesDspCurrentConfig, convolverEnabled: true }
  if (jamesDspLoadStatus === 'connected' && jamesDspNode) {
    postIrToJamesDsp(buffer, mainGain, sendGain, true)
  } else if (jamesDspLoadStatus === 'none' && jamesDspCurrentConfig.enabled) {
    loadJamesDspNode()
  }
}

const scheduleIrReload = () => {
  if (!jamesDspPendingIr) return
  if (jamesDspIrDebounceTimer) clearTimeout(jamesDspIrDebounceTimer)
  jamesDspIrDebounceTimer = setTimeout(() => {
    jamesDspIrDebounceTimer = null
    if (!jamesDspPendingIr) return
    postIrToJamesDsp(
      jamesDspPendingIr.buffer,
      jamesDspPendingIr.mainGain,
      jamesDspPendingIr.sendGain,
      jamesDspCurrentConfig.convolverEnabled
    )
  }, 80)
}

export const setConvolverMainGain = (gain: number) => {
  if (!jamesDspPendingIr || jamesDspPendingIr.mainGain === gain) return
  jamesDspPendingIr = { ...jamesDspPendingIr, mainGain: gain }
  scheduleIrReload()
}

export const setConvolverSendGain = (gain: number) => {
  if (!jamesDspPendingIr || jamesDspPendingIr.sendGain === gain) return
  jamesDspPendingIr = { ...jamesDspPendingIr, sendGain: gain }
  scheduleIrReload()
}

const connectNode = () => {
  if (isConnected) return
  console.log('connect Node')
  isConnected = true
  if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
    disconnectPitchShifterNode()
    return
  }
  rewireEffectChain()
}
const disconnectNode = () => {
  if (!isConnected) return
  console.log('disconnect Node')
  isConnected = false
  if (pitchShifterNodeTempValue == 1 && pitchShifterNodeLoadStatus == 'connected') {
    disconnectPitchShifterNode()
    return
  }
  rewireEffectChain()
}
let removePitchDeckListeners: (() => void) | null = null
const connectPitchShifterNode = () => {
  console.log('connect Pitch Shifter Node')
  removePitchDeckListeners?.()
  const offPlaying = onPlaying(connectNode)
  const offPause = onPause(disconnectNode)
  const offWaiting = onWaiting(disconnectNode)
  const offEmptied = onEmptied(disconnectNode)
  removePitchDeckListeners = () => {
    offPlaying()
    offPause()
    offWaiting()
    offEmptied()
  }
  if (activeAudio()?.paused) isConnected = false

  pitchShifterNodeLoadStatus = 'connected'
  pitchShifterNodePitchFactor!.value = pitchShifterNodeTempValue
  rewireEffectChain()
}
const disconnectPitchShifterNode = () => {
  console.log('disconnect Pitch Shifter Node')
  pitchShifterNodeLoadStatus = 'unconnect'

  removePitchDeckListeners?.()
  removePitchDeckListeners = null
  isConnected = true
  rewireEffectChain()
}
const loadPitchShifterNode = () => {
  pitchShifterNodeLoadStatus = 'loading'
  initAdvancedAudioFeatures()
  const ctxAtStart = audioContext
  if (!ctxAtStart?.audioWorklet) {
    pitchShifterNodeLoadStatus = 'none'
    return
  }
  // source -> analyser -> audioWorklet(pitch shifter) -> [jamesDspNode] -> gain
  void import('./pitch-shifter/phase-vocoder?worker&url')
    .then(async ({ default: url }) => {
      await ctxAtStart.audioWorklet.addModule(url)
      if (audioContext !== ctxAtStart || !gainNode) {
        pitchShifterNodeLoadStatus = 'none'
        return
      }
      console.log('pitch shifter audio worklet loaded')
      // https://github.com/olvb/phaze/issues/26#issuecomment-1574629971
      pitchShifterNode = new AudioWorkletNode(ctxAtStart, 'phase-vocoder-processor', { outputChannelCount: [2] })
      const pitchFactorParam = pitchShifterNode.parameters.get('pitchFactor')
      if (!pitchFactorParam) {
        pitchShifterNodeLoadStatus = 'none'
        return
      }
      pitchShifterNodePitchFactor = pitchFactorParam
      pitchShifterNodeLoadStatus = 'unconnect'
      if (pitchShifterNodeTempValue == 1) return

      connectPitchShifterNode()
    })
    .catch((err) => {
      console.error('load pitch shifter node error:', err)
      pitchShifterNodeLoadStatus = 'none'
    })
}

export const setPitchShifter = (val: number) => {
  // console.log('setPitchShifter', val)
  pitchShifterNodeTempValue = val
  switch (pitchShifterNodeLoadStatus) {
    case 'loading':
      break
    case 'none':
      if (val != 1) loadPitchShifterNode()
      break
    case 'connected':
      // a: 1 = 半音
      // value = 2 ** (a / 12)
      pitchShifterNodePitchFactor!.value = val
      if (val == 1) disconnectPitchShifterNode()
      break
    case 'unconnect':
      if (val != 1) connectPitchShifterNode()
      break
  }
}

// export const hasInitedAdvancedAudioFeatures = (): boolean => gainNode != null

const resolveMediaUrl = (src: string) =>
  buildUrl(src, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)

const clearDeck = (el: HTMLAudioElement | null) => {
  if (!el) return
  el.pause()
  el.autoplay = false
  el.muted = true
  el.src = ''
  el.removeAttribute('src')
}

export const clearPrewarm = () => {
  cancelCrossfade(false)
  clearDeck(standbyAudio())
}

export const prewarmResource = (src: string) => {
  if (crossfadeState) return
  const standby = standbyAudio()
  if (!standby || !src) return
  const resolved = resolveMediaUrl(src)
  if (activeAudio()?.src === resolved || standby.src === resolved) return
  standby.autoplay = false
  standby.muted = true
  standby.volume = 0
  standby.preload = 'auto'
  standby.src = resolved
  standby.load()
}

export const isPrewarmedReady = (src: string): boolean => {
  const standby = standbyAudio()
  if (!standby || !src) return false
  return standby.src === resolveMediaUrl(src) && standby.readyState >= 2
}

export const startCrossfade = (src: string, durationSec: number, onComplete?: () => void): boolean => {
  const active = activeAudio()
  const standby = standbyAudio()
  if (!active || !standby || !src || durationSec <= 0 || desiredLoop) return false
  const resolved = resolveMediaUrl(src)
  if (crossfadeState?.src === resolved) return true
  if (standby.src !== resolved || standby.readyState < 2) return false

  cancelCrossfade(false)
  const remainingSec =
    Number.isFinite(active.duration) && active.duration > 0
      ? Math.max(0, active.duration - active.currentTime)
      : durationSec
  const safeRate = Math.max(0.25, desiredRate)
  const wallSec = Math.min(durationSec, Math.max(0.5, (remainingSec - 0.15) / safeRate))
  const durationMs = Math.max(500, wallSec * 1000)
  standby.autoplay = false
  standby.muted = desiredMuted
  standby.defaultPlaybackRate = desiredRate
  standby.playbackRate = desiredRate
  standby.preservesPitch = desiredPreservesPitch
  standby.loop = false
  applyDeckGainLevels(1, 0)
  try {
    if (standby.currentTime > 0.05) standby.currentTime = 0
  } catch {}

  const state = {
    src: resolved,
    rafId: null as number | null,
    timerId: null as ReturnType<typeof setInterval> | null,
    startTime: performance.now(),
    durationMs,
    completing: false,
    onComplete,
  }
  crossfadeState = state

  const advance = () => {
    if (crossfadeState !== state) return
    const p = (performance.now() - state.startTime) / state.durationMs
    const { outgoing, incoming } = equalPowerGains(p, 1)
    applyDeckGainLevels(outgoing, incoming)
    if (p >= 1) {
      if (state.rafId != null) cancelAnimationFrame(state.rafId)
      state.rafId = null
      if (state.timerId != null) clearInterval(state.timerId)
      state.timerId = null
      // Mark completing so synchronous musicChanged/setStop hooks during skipNext
      // preserve the already-faded-in standby deck for a true 0ms handoff.
      state.completing = true
      const cb = state.onComplete
      state.onComplete = undefined
      cb?.()
      if (crossfadeState === state) {
        // onComplete did not hand off via setResource() (e.g. stop_after_current, idle_end, noop);
        // cancel crossfade cleanly so standby never leaks as full-volume ghost audio.
        cancelCrossfade(false)
      }
      return
    }
  }

  const step = () => {
    advance()
    if (crossfadeState === state && !state.completing) {
      state.rafId = requestAnimationFrame(step)
    }
  }

  void standby
    .play()
    .then(() => {
      if (crossfadeState !== state) return
      state.startTime = performance.now()
      state.rafId = requestAnimationFrame(step)
      // Fallback timer ensures crossfade still progresses & completes when tab/window is hidden and rAF is throttled.
      state.timerId = setInterval(advance, 50)
    })
    .catch(() => {
      if (crossfadeState === state) cancelCrossfade(false)
    })
  return true
}

export const setResource = (src: string) => {
  const active = activeAudio()
  const standby = standbyAudio()
  if (!active || !standby) return
  const resolved = resolveMediaUrl(src)

  const wasCrossfadingThis = crossfadeState?.src === resolved
  if (crossfadeState) {
    if (crossfadeState.rafId != null) cancelAnimationFrame(crossfadeState.rafId)
    if (crossfadeState.timerId != null) clearInterval(crossfadeState.timerId)
    crossfadeState = null
  }

  if (standby.src === resolved && standby.readyState >= 2) {
    activeIdx = activeIdx === 0 ? 1 : 0
    clearDeck(active)
    standby.autoplay = true
    syncAudioProps(standby)
    applyDeckGainLevels(1, 0)
    if (!wasCrossfadingThis && standby.currentTime > 0.05) {
      try {
        standby.currentTime = 0
      } catch {
        // ignore if seekable range is not established yet
      }
    }
    standby.dispatchEvent(new Event('loadstart'))
    standby.dispatchEvent(new Event('loadeddata'))
    standby.dispatchEvent(new Event('canplay'))
    if (standby.paused) {
      handlePlayPromise(standby.play(), standby)
    } else {
      standby.dispatchEvent(new Event('playing'))
    }
    return
  }

  clearDeck(standby)
  active.autoplay = false
  syncAudioProps(active)
  applyDeckGainLevels(1, 0)
  active.src = resolved
  handlePlayPromise(active.play(), active)
}

export const setPlay = () => {
  if (audioContext?.state === 'suspended') {
    void audioContext.resume().catch(() => {})
  }
  const active = activeAudio()
  if (active) handlePlayPromise(active.play(), active)
}

export const setPause = () => {
  cancelCrossfade(false)
  activeAudio()?.pause()
}

export const setStop = () => {
  // Preserve prewarmed standby deck for 0ms gapless & completing crossfade swaps.
  // Explicit user stop calls clearPrewarm() separately via PlaybackFsm.USER_STOP.
  if (crossfadeState && !crossfadeState.completing) {
    cancelCrossfade(true)
  }
  const active = activeAudio()
  if (active) {
    active.pause()
    active.src = ''
    active.removeAttribute('src')
  }
}

export const isEmpty = (): boolean => !activeAudio()?.src
export const getSrc = (): string | undefined => activeAudio()?.src

export const setLoopPlay = (isLoop: boolean) => {
  desiredLoop = isLoop
  const active = activeAudio()
  if (active) active.loop = isLoop
}

export const getPlaybackRate = (): number => {
  return activeAudio()?.defaultPlaybackRate ?? desiredRate
}

export const setPlaybackRate = (rate: number) => {
  desiredRate = rate
  const active = activeAudio()
  if (active) {
    active.defaultPlaybackRate = rate
    active.playbackRate = rate
  }
  if (crossfadeState) {
    const standby = standbyAudio()
    if (standby) {
      standby.defaultPlaybackRate = rate
      standby.playbackRate = rate
    }
  }
}

export const setPreservesPitch = (preservesPitch: boolean) => {
  desiredPreservesPitch = preservesPitch
  const active = activeAudio()
  if (active) active.preservesPitch = preservesPitch
  if (crossfadeState) {
    const standby = standbyAudio()
    if (standby) standby.preservesPitch = preservesPitch
  }
}

export const getMute = (): boolean => {
  return activeAudio()?.muted ?? desiredMuted
}

export const setMute = (isMute: boolean) => {
  desiredMuted = isMute
  const active = activeAudio()
  if (active) active.muted = isMute
  if (crossfadeState) {
    const standby = standbyAudio()
    if (standby) standby.muted = isMute
  }
}

export const getCurrentTime = () => {
  return activeAudio()?.currentTime ?? 0
}

export const setCurrentTime = (time: number) => {
  if (crossfadeState?.completing) return
  cancelCrossfade(false)
  const active = activeAudio()
  if (active) active.currentTime = time
}

export const setMediaDeviceId = async (mediaDeviceId: string) => {
  desiredSinkId = mediaDeviceId
  const active = activeAudio()
  if (active && !gainNode) await active.setSinkId(mediaDeviceId)
  if (audioContext) {
    if (audioContext.setSinkId) await audioContext.setSinkId(mediaDeviceId === 'default' ? '' : mediaDeviceId)
    else {
      if (mediaDeviceId !== 'default') initAudioOutputDestination()
      await setAudioOutputDevice(mediaDeviceId)
    }
  }
}

export const setVolume = (volume: number) => {
  desiredVolume = volume
  if (gainNode && deckGains) {
    gainNode.gain.value = volume
    return
  }
  if (crossfadeState) return
  const active = activeAudio()
  if (active) active.volume = volume
}

export const getDuration = () => {
  return activeAudio()?.duration ?? 0
}

export const getBufferedFraction = (): number => {
  const active = activeAudio()
  if (!active || !Number.isFinite(active.duration) || active.duration <= 0) return 0
  const buffered = active.buffered
  if (!buffered || buffered.length === 0) return 0
  const current = active.currentTime
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= current + 0.5 && buffered.end(i) >= current) {
      return Math.max(0, Math.min(1, buffered.end(i) / active.duration))
    }
  }
  return Math.max(0, Math.min(1, buffered.end(buffered.length - 1) / active.duration))
}

type Noop = () => void

const addDeckEvent = (eventName: keyof HTMLMediaElementEventMap, callback: Noop) => {
  if (!decks) throw new Error('audio not defined')
  const [deck0, deck1] = decks
  const on0 = () => {
    if (activeAudio() === deck0) callback()
  }
  const on1 = () => {
    if (activeAudio() === deck1) callback()
  }
  deck0.addEventListener(eventName, on0)
  deck1.addEventListener(eventName, on1)
  return () => {
    deck0.removeEventListener(eventName, on0)
    deck1.removeEventListener(eventName, on1)
  }
}

export const onPlaying = (callback: Noop) => addDeckEvent('playing', callback)
export const onPause = (callback: Noop) => addDeckEvent('pause', callback)
export const onEnded = (callback: Noop) => addDeckEvent('ended', callback)
export const onError = (callback: Noop) => addDeckEvent('error', callback)
export const onLoadeddata = (callback: Noop) => addDeckEvent('loadeddata', callback)
export const onLoadstart = (callback: Noop) => addDeckEvent('loadstart', callback)
export const onCanplay = (callback: Noop) => addDeckEvent('canplay', callback)
export const onEmptied = (callback: Noop) => addDeckEvent('emptied', callback)
export const onTimeupdate = (callback: Noop) => addDeckEvent('timeupdate', callback)
export const onWaiting = (callback: Noop) => addDeckEvent('waiting', callback)
export const onSeeked = (callback: Noop) => addDeckEvent('seeked', callback)

export const getErrorCode = () => {
  const active = activeAudio()
  if (active?.error) console.error(active.error)
  return active?.error?.code
}
