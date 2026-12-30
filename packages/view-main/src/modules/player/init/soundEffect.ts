import { onRelease } from '@/modules/app/shared'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import {
  freqs,
  getAudioContext,
  interpolate10To15Bands,
  notifyLoudnessTrackChanged,
  setConvolver,
  setConvolverMainGain,
  setConvolverSendGain,
  setJamesDspConfig,
  setLoudnessNormalization,
  setPitchShifter,
  type JamesDspConfig,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'

const cache = new Map<string, AudioBuffer>()
let cacheSampleRate = 0
let convolverReqSeq = 0

const loadBuffer = async (name: string) => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
  const path = (await import(`../../../assets/medias/filters/${name.replace('.wav', '')}.wav`)).default as string
  const ctx = getAudioContext()
  if (!ctx) throw new Error('AudioContext not initialized')
  if (cacheSampleRate !== ctx.sampleRate) {
    cache.clear()
    cacheSampleRate = ctx.sampleRate
  }
  return new Promise<AudioBuffer>((resolve, reject) => {
    if (cache.has(path)) {
      resolve(cache.get(path)!)
      return
    }
    const request = new XMLHttpRequest()
    request.open('GET', path, true)
    request.responseType = 'arraybuffer'

    request.onload = function () {
      const liveCtx = getAudioContext()
      if (!liveCtx) {
        reject(new Error('AudioContext not initialized'))
        return
      }
      void liveCtx.decodeAudioData(
        request.response as ArrayBuffer,
        (buffer) => {
          cache.set(path, buffer)
          resolve(buffer)
        },
        (error) => {
          reject(error)
          console.error('decodeAudioData error', error)
        }
      )
    }

    request.onerror = function () {
      reject(new Error('XHR error'))
    }

    request.send()
  })
}

const buildJamesDspConfig = (): JamesDspConfig => {
  const s = settingState.setting
  const bands10 = freqs.map((hz) => s[`player.soundEffect.biquadFilter.hz${hz}`] ?? 0)
  const eqEnabled = bands10.some((v) => Math.abs(v) > 0.05)

  return {
    enabled: Boolean(s['player.soundEffect.jamesdsp.enable']),
    eqEnabled,
    eqGains15: interpolate10To15Bands(bands10),
    bassGainDb: Number(s['player.soundEffect.jamesdsp.bassGainDb']) || 0,
    stereoLevel: Number(s['player.soundEffect.jamesdsp.stereoLevel']) || 0,
    crossfeedMode: typeof s['player.soundEffect.jamesdsp.crossfeedMode'] === 'number'
      ? s['player.soundEffect.jamesdsp.crossfeedMode']
      : -1,
    reverbPreset: typeof s['player.soundEffect.jamesdsp.reverbPreset'] === 'number'
      ? s['player.soundEffect.jamesdsp.reverbPreset']
      : -1,
    tubeDriveDb: Number(s['player.soundEffect.jamesdsp.tubeDriveDb']) || 0,
    postGainDb: Math.max(0, Number(s['player.soundEffect.jamesdsp.postGainDb']) || 0),
    convolverEnabled: Boolean(s['player.soundEffect.convolution.fileName']),
  }
}

const syncJamesDsp = () => {
  setJamesDspConfig(buildJamesDspConfig())
}

const syncConvolverFile = (fileName: string | null) => {
  const seq = ++convolverReqSeq
  if (fileName) {
    void loadBuffer(fileName)
      .then((buffer) => {
        if (seq !== convolverReqSeq) return
        setConvolver(
          buffer,
          settingState.setting['player.soundEffect.convolution.mainGain'] / 10,
          settingState.setting['player.soundEffect.convolution.sendGain'] / 10
        )
      })
      .catch((err) => {
        if (seq !== convolverReqSeq) return
        console.error('Failed to load convolution IR:', err)
      })
  } else {
    setConvolver(null, 0, 0)
  }
}

const init = () => {
  syncJamesDsp()
  setLoudnessNormalization(Boolean(settingState.setting['player.loudnessNormalization']))
  if (settingState.setting['player.soundEffect.convolution.fileName']) {
    syncConvolverFile(settingState.setting['player.soundEffect.convolution.fileName'])
  }
  if (settingState.setting['player.soundEffect.pitchShifter.playbackRate'] != 1) {
    setPitchShifter(settingState.setting['player.soundEffect.pitchShifter.playbackRate'])
  }
}

const unregistered = createUnsubscriptionSet()
export const initSoundEffect = () => {
  onRelease(() => {
    convolverReqSeq++
    cache.clear()
    cacheSampleRate = 0
    unregistered.clear()
  })
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          notifyLoudnessTrackChanged()
        })
      )
      unregistered.add(
        settingEvent.on('updated', (keys) => {
          let needsDspSync = false
          for (const key of keys) {
            if (key === 'player.loudnessNormalization') {
              setLoudnessNormalization(Boolean(settingState.setting['player.loudnessNormalization']))
              continue
            }
            if (!key.startsWith('player.soundEffect.')) continue
            if (key === 'player.soundEffect.convolution.fileName') {
              const fileName = settingState.setting['player.soundEffect.convolution.fileName']
              setTimeout(() => {
                syncConvolverFile(fileName)
              })
              needsDspSync = true
            } else if (key === 'player.soundEffect.convolution.mainGain') {
              if (settingState.setting['player.soundEffect.convolution.fileName']) {
                setConvolverMainGain(settingState.setting['player.soundEffect.convolution.mainGain'] / 10)
              }
            } else if (key === 'player.soundEffect.convolution.sendGain') {
              if (settingState.setting['player.soundEffect.convolution.fileName']) {
                setConvolverSendGain(settingState.setting['player.soundEffect.convolution.sendGain'] / 10)
              }
            } else if (key === 'player.soundEffect.pitchShifter.playbackRate') {
              setPitchShifter(settingState.setting['player.soundEffect.pitchShifter.playbackRate'])
            } else if (
              key.startsWith('player.soundEffect.jamesdsp.') ||
              key.startsWith('player.soundEffect.biquadFilter.')
            ) {
              needsDspSync = true
            }
          }
          if (needsDspSync) {
            syncJamesDsp()
          }
        })
      )
    })

    init()
  })
}
