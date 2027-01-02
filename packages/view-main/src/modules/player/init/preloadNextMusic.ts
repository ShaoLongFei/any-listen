import { onRelease } from '@/modules/app/shared'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import {
  cancelCrossfade,
  clearPrewarm,
  completeCrossfadeIfActive,
  getPlaybackRate,
  isCrossfading,
  isPrewarmedReady,
  onTimeupdate,
  prewarmResource,
  startCrossfade,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'
import { getAudioPreparedUrl } from '@/shared/ipc/music'
import { recordPlayStat } from '@/shared/ipc/player'

import {
  createPrewarmGuard,
  shouldTriggerCrossfade,
  shouldTriggerPredictivePrefetch,
} from '../audio/predictivePrefetch'
import { listeningSessionTracker } from '../listeningSessionTracker'
import { nextPreparation } from '../preparation'
import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'
import { getNextPlayMusicInfo, resetRandomNextMusicInfo, skipNext } from '../store/playerActions'
import { getMusicLyric, getMusicPic, getMusicUrl } from '../store/playerRemoteAction'
import { playerState } from '../store/state'

const prewarmGuard = createPrewarmGuard()
const metadataWarmed = new Set<string>()
let currentNextPrepared: { track: Koda.Music.MusicInfo | null; status: string } = {
  track: null,
  status: 'idle',
}

export const peekPrewarmedUrl = (musicId: string): string | null => {
  const url = prewarmGuard.peek(musicId)
  if (!url) return null
  if (!isPrewarmedReady(url)) return null
  return url
}

const warmTrackMetadata = (track: Koda.Music.MusicInfo) => {
  if (metadataWarmed.has(track.id)) return
  if (metadataWarmed.size > 200) metadataWarmed.clear()
  metadataWarmed.add(track.id)
  void getMusicPic({ musicInfo: track }).catch(() => {})
  void getMusicLyric({ musicInfo: track }).catch(() => {})
}

const invalidateStalePrewarm = (keepTrackId?: string | null) => {
  if (isCrossfading()) return
  const shouldClearStandby = prewarmGuard.invalidate(keepTrackId)
  if (shouldClearStandby) {
    clearPrewarm()
  }
}

/**
 * Proactively resolve next track URL (warming head + tail-moov into shared cache)
 * and pre-load the standby `<audio>` deck so advancing achieves 0ms gapless transition.
 */
const prewarmNextTrack = async (track: Koda.Music.MusicInfo, allowDirectResolve: boolean) => {
  if (!playerState.playing || !track.id) return
  if (!settingState.setting['player.audioPrefetch']) return
  if (settingState.setting['player.togglePlayMethod'] === 'singleLoop') return
  if (playerState.musicInfo.id === track.id) return

  warmTrackMetadata(track)

  const existing = prewarmGuard.peek(track.id)
  if (existing) {
    prewarmResource(existing)
    return
  }

  const token = prewarmGuard.begin(track.id)
  if (token === null) return

  try {
    let url = await getAudioPreparedUrl(track).catch(() => null)
    if (!prewarmGuard.isCurrent(token, track.id) || !playerState.playing) {
      prewarmGuard.fail(token, track.id)
      return
    }
    if (!url && allowDirectResolve) {
      const resolved = await getMusicUrl({ musicInfo: track }).catch(() => null)
      url = resolved?.url || null
    }
    if (!url || !playerState.playing) {
      prewarmGuard.fail(token, track.id)
      return
    }
    if (!prewarmGuard.commit(token, track.id, url)) return
    prewarmResource(url)
  } catch {
    prewarmGuard.fail(token, track.id)
  }
}

let predictiveResolveInFlight = false
const triggerPredictivePrewarm = async () => {
  if (predictiveResolveInFlight || !playerState.playing) return
  if (!settingState.setting['player.audioPrefetch']) return
  if (settingState.setting['player.togglePlayMethod'] === 'singleLoop') return
  predictiveResolveInFlight = true
  try {
    const nextTrack =
      currentNextPrepared.track ?? (await getNextPlayMusicInfo().catch(() => null))?.musicInfo ?? null
    if (!nextTrack || !playerState.playing) return
    await prewarmNextTrack(nextTrack, true)
  } finally {
    predictiveResolveInFlight = false
  }
}

let crossfadeTriggeredTrackId = ''

const resetPreloadInfo = () => {
  listeningSessionTracker.onTrackChanged(
    playerState.playMusicInfo?.musicInfo ?? null,
    playerState.queueOrigin,
    playerState.progress.nowPlayTime,
    playerState.progress.maxPlayTime
  )
  crossfadeTriggeredTrackId = ''

  const activeId = playerState.musicInfo.id ?? null
  if (activeId && prewarmGuard.peek(activeId)) {
    prewarmGuard.invalidate(activeId)
  } else {
    invalidateStalePrewarm(null)
  }
}

const evaluatePredictiveWindow = (time: number, duration: number) => {
  if (!settingState.setting['player.audioPrefetch']) return
  if (!shouldTriggerPredictivePrefetch({ currentTime: time, duration, isPlaying: playerState.playing })) {
    return
  }

  const nextTrack = currentNextPrepared.track
  if (nextTrack && (currentNextPrepared.status === 'ready' || currentNextPrepared.status === 'buffering')) {
    void prewarmNextTrack(nextTrack, true)
  } else {
    void triggerPredictivePrewarm()
  }

  const crossfadeSec = settingState.setting['player.crossfadeSeconds'] ?? 0
  const candidateTrackId = nextTrack?.id ?? prewarmGuard.getState().prewarmedTrackId
  const nextUrl = candidateTrackId ? peekPrewarmedUrl(candidateTrackId) : null
  if (
    nextUrl &&
    shouldTriggerCrossfade({
      currentTime: time,
      duration,
      crossfadeSec,
      isSingleLoop: settingState.setting['player.togglePlayMethod'] === 'singleLoop',
      isCrossfading: isCrossfading(),
      alreadyTriggered: crossfadeTriggeredTrackId === playerState.musicInfo.id,
      hasPrewarmedReady: true,
      playbackRate: getPlaybackRate(),
    })
  ) {
    const started = startCrossfade(nextUrl, crossfadeSec, () => {
      void skipNext(true)
    })
    if (started) {
      crossfadeTriggeredTrackId = playerState.musicInfo.id ?? ''
    }
  }
}

const unregistered = createUnsubscriptionSet()
export const initPreloadNextMusic = () => {
  onRelease(() => {
    invalidateStalePrewarm(null)
    listeningSessionTracker.reset()
    unregistered.clear()
  })
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        listeningSessionTracker.onRecordStat((payload) => {
          void recordPlayStat(payload)
            .then(() => {
              window.dispatchEvent(new CustomEvent('anylisten:monthly-report-updated'))
            })
            .catch(() => {})
        })
      )

      unregistered.add(playerEvent.on('musicChanged', resetPreloadInfo))
      unregistered.add(
        playerEvent.on('playListChanged', () => {
          void getNextPlayMusicInfo()
            .then((next) => invalidateStalePrewarm(next?.musicInfo.id ?? null))
            .catch(() => invalidateStalePrewarm(null))
        })
      )
      unregistered.add(
        playerEvent.on('playHistoryListChanged', () => {
          void getNextPlayMusicInfo()
            .then((next) => invalidateStalePrewarm(next?.musicInfo.id ?? null))
            .catch(() => invalidateStalePrewarm(null))
        })
      )
      unregistered.add(
        settingEvent.on('updated', (keys) => {
          if (
            keys.includes('player.togglePlayMethod') ||
            keys.includes('player.playQuality') ||
            keys.includes('player.audioPrefetch')
          ) {
            if (keys.includes('player.togglePlayMethod')) resetRandomNextMusicInfo()
            invalidateStalePrewarm(null)
          }
        })
      )
      unregistered.add(
        nextPreparation.subscribe(({ track, status }) => {
          currentNextPrepared = { track, status }
          if (!settingState.setting['player.audioPrefetch']) return
          if (!track || !playerState.playing) {
            if (!track) invalidateStalePrewarm(null)
            return
          }
          const currentPrewarmed = prewarmGuard.getState().prewarmedTrackId
          if (currentPrewarmed && currentPrewarmed !== track.id && currentPrewarmed !== playerState.musicInfo.id) {
            invalidateStalePrewarm(track.id)
          }
          if (status === 'ready') {
            void prewarmNextTrack(track, false)
          } else if (status === 'buffering') {
            warmTrackMetadata(track)
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerLoadeddata', () => {
          const duration = playerState.progress.maxPlayTime
          const time = playerState.progress.nowPlayTime
          evaluatePredictiveWindow(time, duration)
        })
      )
      unregistered.add(
        onTimeupdate(() => {
          const time = playerState.progress.nowPlayTime
          const duration = playerState.progress.maxPlayTime

          listeningSessionTracker.onTimeUpdate({
            trackId: playerState.musicInfo.id,
            musicInfo: playerState.playMusicInfo?.musicInfo ?? null,
            origin: playerState.queueOrigin,
            playing: playerState.playing,
            currentTimeSec: time,
            durationSec: duration,
          })

          evaluatePredictiveWindow(time, duration)
        })
      )
      unregistered.add(
        playerEvent.on('playerEnded', () => {
          listeningSessionTracker.onTrackEnded()
          if (!completeCrossfadeIfActive()) {
            cancelCrossfade(false)
          }
        })
      )
      unregistered.add(
        playerEvent.on('error', () => {
          listeningSessionTracker.onPlayError()
        })
      )
    })
  })
}
