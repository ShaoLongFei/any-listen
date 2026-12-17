import { buildUrl } from '@any-listen/web'

import { onRelease } from '@/modules/app/shared'
import { appState } from '@/modules/app/store/state'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import {
  cancelCrossfade,
  clearPrewarm,
  isCrossfading,
  isPrewarmedReady,
  onTimeupdate,
  prewarmResource,
  startCrossfade,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'
import { getAudioPreparedUrl } from '@/shared/ipc/music'
import { recordPlayStat } from '@/shared/ipc/player'

import { nextPreparation } from '../preparation'
import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'
import { getNextPlayMusicInfo, resetRandomNextMusicInfo, skipNext } from '../store/playerActions'
import { getMusicLyric, getMusicPic, getMusicUrl } from '../store/playerRemoteAction'
import { playerState } from '../store/state'

const prewarmedUrls = new Map<string, string>()
const metadataWarmed = new Set<string>()
let prewarmRequestingId = ''

export const peekPrewarmedUrl = (musicId: string): string | null => {
  const url = prewarmedUrls.get(musicId)
  if (!url) return null
  if (!isPrewarmedReady(url)) return null
  return url
}

const warmTrackMetadata = (track: AnyListen.Music.MusicInfo) => {
  if (metadataWarmed.has(track.id)) return
  if (metadataWarmed.size > 200) metadataWarmed.clear()
  metadataWarmed.add(track.id)
  void getMusicPic({ musicInfo: track }).catch(() => {})
  void getMusicLyric({ musicInfo: track }).catch(() => {})
}

const prewarmPreparedNext = async (track: AnyListen.Music.MusicInfo) => {
  warmTrackMetadata(track)
  if (prewarmRequestingId === track.id) return
  const existing = prewarmedUrls.get(track.id)
  if (existing) {
    prewarmResource(existing)
    return
  }
  prewarmRequestingId = track.id
  try {
    const url = await getAudioPreparedUrl(track).catch(() => null)
    if (!url || !playerState.playing) return
    if (prewarmedUrls.size > 20) prewarmedUrls.clear()
    prewarmedUrls.set(track.id, url)
    prewarmResource(url)
  } finally {
    if (prewarmRequestingId === track.id) prewarmRequestingId = ''
  }
}

let audio: HTMLAudioElement
const PRELOAD_TIME = 15
const initAudio = () => {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (audio) return
  audio = new Audio()
  audio.controls = false
  audio.preload = 'auto'
  audio.crossOrigin = 'anonymous'
  audio.muted = true
  audio.volume = 0
  audio.autoplay = true
  audio.addEventListener('playing', () => {
    audio.pause()
  })
}
const checkMusicUrl = async (url: string): Promise<boolean> => {
  initAudio()
  return new Promise<boolean>((resolve) => {
    const clear = () => {
      audio.removeEventListener('error', handleErr)
      audio.removeEventListener('canplay', handlePlay)
    }
    const handleErr = () => {
      clear()
      // https://developer.mozilla.org/en-US/docs/Web/API/MediaError/code
      // MediaError.MEDIA_ERR_ABORTED
      if (audio.error?.code === 1) {
        resolve(true)
      } else {
        resolve(false)
      }
    }
    const handlePlay = () => {
      clear()
      resolve(true)
    }
    audio.addEventListener('error', handleErr)
    audio.addEventListener('canplay', handlePlay)
    audio.src = buildUrl(url, settingState.setting['network.proxyAllResources'], appState.proxyServerHost)
  }).finally(() => {
    audio.src = ''
  })
}

const preloadMusicInfo = {
  isLoading: false,
  preProgress: 0,
  info: null as AnyListen.Player.PlayMusicInfo | null,
}
let crossfadeTriggeredTrackId = ''
let statTracker: {
  trackId: string
  musicInfo: AnyListen.Music.MusicInfo | null
  accumulatedSec: number
  lastTime: number
  recorded: boolean
} = {
  trackId: '',
  musicInfo: null,
  accumulatedSec: 0,
  lastTime: 0,
  recorded: false,
}

const flushTrackStat = (minSeconds = 10) => {
  if (statTracker.recorded || !statTracker.musicInfo || statTracker.accumulatedSec < minSeconds) return
  statTracker.recorded = true
  const payload = {
    musicInfo: statTracker.musicInfo,
    seconds: Math.round(statTracker.accumulatedSec),
  }
  void recordPlayStat(payload)
    .then(() => {
      window.dispatchEvent(new CustomEvent('anylisten:monthly-report-updated'))
    })
    .catch(() => {})
}

const resetPreloadInfo = () => {
  flushTrackStat(10)
  preloadMusicInfo.preProgress = 0
  preloadMusicInfo.info = null
  preloadMusicInfo.isLoading = false
  crossfadeTriggeredTrackId = ''
  statTracker = {
    trackId: playerState.musicInfo.id ?? '',
    musicInfo: playerState.playMusicInfo?.musicInfo ?? null,
    accumulatedSec: 0,
    lastTime: 0,
    recorded: false,
  }
}
const preloadNextMusicUrl = async (curTime: number) => {
  if (preloadMusicInfo.isLoading || curTime - preloadMusicInfo.preProgress < 3) return
  preloadMusicInfo.isLoading = true
  console.log('preload next music url')
  const info = await getNextPlayMusicInfo()
  if (info) {
    preloadMusicInfo.info = info
    const { url } = await getMusicUrl({ musicInfo: info.musicInfo }).catch(() => ({ url: '' }))
    if (url) {
      console.log('preload URL resolved')
      const result = await checkMusicUrl(url)
      if (!result) {
        const { url } = await getMusicUrl({ musicInfo: info.musicInfo, isRefresh: true }).catch(() => ({ url: '' }))
        // 空地址不进检查：audio.src 置空不会触发任何事件，checkMusicUrl 会永远挂起并泄漏监听器
        if (url) void checkMusicUrl(url)
        console.log('preload URL refreshed')
      }
    }
  }
  preloadMusicInfo.isLoading = false
}

let unregistered = createUnsubscriptionSet()
export const initPreloadNextMusic = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('setProgress', (time: number, maxTime?: number) => {
          if (!playerState.musicInfo.id) return
          preloadMusicInfo.preProgress = time
        })
      )
      unregistered.add(playerEvent.on('musicChanged', resetPreloadInfo))
      unregistered.add(
        settingEvent.on('updated', (keys) => {
          if (keys.includes('player.togglePlayMethod')) {
            if (!preloadMusicInfo.info || preloadMusicInfo.info.playLater) return
            resetRandomNextMusicInfo()
            preloadMusicInfo.info = null
            preloadMusicInfo.preProgress = playerState.progress.nowPlayTime
          }
        })
      )
      unregistered.add(
        nextPreparation.subscribe(({ track, status }) => {
          if (!settingState.setting['player.audioPrefetch']) return
          if (!track || !playerState.playing) {
            if (!track) clearPrewarm()
            return
          }
          if (status === 'ready') {
            void prewarmPreparedNext(track)
          } else if (status === 'buffering') {
            warmTrackMetadata(track)
          }
        })
      )
      unregistered.add(
        onTimeupdate(() => {
          const time = playerState.progress.nowPlayTime
          const duration = playerState.progress.maxPlayTime

          // Accumulate genuine listening seconds for B1 Monthly Listening Column
          if (playerState.playing && playerState.musicInfo.id) {
            if (statTracker.trackId !== playerState.musicInfo.id) {
              statTracker = {
                trackId: playerState.musicInfo.id,
                musicInfo: playerState.playMusicInfo?.musicInfo ?? null,
                accumulatedSec: 0,
                lastTime: time,
                recorded: false,
              }
            } else {
              const delta = time - statTracker.lastTime
              if (delta > 0 && delta < 3) {
                statTracker.accumulatedSec += delta
              }
              statTracker.lastTime = time
              if (!statTracker.recorded && statTracker.accumulatedSec >= 25) {
                flushTrackStat(25)
              }
            }
          }

          if (settingState.setting['player.audioPrefetch']) {
            const crossfadeSec = settingState.setting['player.crossfadeSeconds'] ?? 0
            if (duration > 0 && duration - time < 25) {
              let currentNext: { track: AnyListen.Music.MusicInfo | null; status: string } | undefined
              const unsub = nextPreparation.subscribe((val) => { currentNext = val })
              unsub()
              if (currentNext?.track && (currentNext.status === 'ready' || currentNext.status === 'buffering')) {
                void prewarmPreparedNext(currentNext.track)
              }
              if (
                crossfadeSec > 0 &&
                currentNext?.track &&
                settingState.setting['player.togglePlayMethod'] !== 'singleLoop' &&
                duration > crossfadeSec + 4 &&
                duration - time <= crossfadeSec &&
                !isCrossfading() &&
                crossfadeTriggeredTrackId !== playerState.musicInfo.id
              ) {
                const nextUrl = peekPrewarmedUrl(currentNext.track.id)
                if (nextUrl) {
                  const started = startCrossfade(nextUrl, crossfadeSec, () => {
                    void skipNext(true)
                  })
                  if (started) {
                    crossfadeTriggeredTrackId = playerState.musicInfo.id ?? ''
                  }
                }
              }
            }
            return
          }
          if (duration > PRELOAD_TIME && duration - time < PRELOAD_TIME && !preloadMusicInfo.info) {
            void preloadNextMusicUrl(time)
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerEnded', () => {
          flushTrackStat(10)
          cancelCrossfade(false)
        })
      )
    })
  })
}
