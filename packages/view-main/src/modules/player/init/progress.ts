import { getDocumentHidden, onVisibilityChange } from '@koda/web'

import { onRelease } from '@/modules/app/shared'
import { commandEvent } from '@/modules/command/event'
import { updateListMusic } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { getCurrentTime, getDuration, isEmpty, onSeeked, onTimeupdate, setCurrentTime } from '@/plugins/player'
import { createUnsubscriptionSet, formatPlayTime2 } from '@/shared'
import { entityStore } from '@/stores/entities.svelte'

import { onPlayerCreated } from '../shared'
import { setMaxPlayTime, setNowPlayTime } from '../store/actions'
import { playerEvent } from '../store/event'
import { playbackDriver } from '../store/playbackDriver'
import { inferQueueOriginFromLegacy, isLibraryOrigin } from '../store/queueOrigin'
import { playerState } from '../store/state'

let restorePlayTime = 0
const mediaBuffer: {
  timeout: ReturnType<typeof setTimeout> | null
} = {
  timeout: null,
}

const seekTo = (time: number) => {
  setNowPlayTime(time)
  setCurrentTime(time)
}

const startBuffering = () => {
  if (mediaBuffer.timeout) return
  // Gentle 12s stall watchdog: avoid destructive forward-seeking during normal FLAC/network buffering.
  // If playback stays stalled for 12s while online, ask playbackDriver to refresh the stream at exact currentTime.
  mediaBuffer.timeout = setTimeout(() => {
    mediaBuffer.timeout = null
    if (!playerState.playing) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const currentTime = getCurrentTime()
    if (currentTime > 0) restorePlayTime = currentTime
    playbackDriver.dispatch({
      type: 'AUDIO_ERROR',
      code: 2,
      documentHidden: getDocumentHidden(),
      autoSkipOnError: Boolean(settingState.setting['player.autoSkipOnError']),
    })
  }, 12000)
}
const clearBufferTimeout = () => {
  if (!mediaBuffer.timeout) return
  clearTimeout(mediaBuffer.timeout)
  mediaBuffer.timeout = null
}
const setProgress = (time: number, maxTime?: number) => {
  if (!playerState.musicInfo.id) return
  const dur = getDuration()
  const mediaNotLoaded = isEmpty() || !Number.isFinite(dur) || dur <= 0
  // Only defer seek via restorePlayTime when media isn't loaded yet (e.g. cold restore before play).
  // Seeking inside already-loaded media executes immediately and must not leave a stale restorePlayTime.
  restorePlayTime = mediaNotLoaded ? time : 0
  if (maxTime != null) setMaxPlayTime(maxTime)
  seekTo(time)
}

let unregistered = createUnsubscriptionSet()
export const initProgress = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('pause', () => {
          clearBufferTimeout()
        })
      )
      unregistered.add(
        playerEvent.on('stop', () => {
          clearBufferTimeout()
          restorePlayTime = 0
          seekTo(0)
        })
      )
      unregistered.add(
        playerEvent.on('error', () => {
          const cur = getCurrentTime()
          if (cur > 0) restorePlayTime = cur // 记录本次出错时的真实播放时间，不复用陈旧 seek 值
        })
      )
      unregistered.add(
        onSeeked(() => {
          restorePlayTime = 0
          setNowPlayTime(getCurrentTime())
        })
      )
      unregistered.add(
        commandEvent.register('seekForward', async (time) => {
          const seekOffset = time ?? 5
          setProgress(Math.min(getCurrentTime() + seekOffset, getDuration()))
        })
      )
      unregistered.add(
        commandEvent.register('seekBackward', async (time) => {
          const seekOffset = time ?? 5
          setProgress(Math.max(getCurrentTime() - seekOffset, 0))
        })
      )
      unregistered.add(playerEvent.on('setProgress', setProgress))
      unregistered.add(
        playerEvent.on('playerLoadeddata', () => {
          setMaxPlayTime(getDuration())
          const active = playerState.playMusicInfo
          if (active && !active.musicInfo.interval && playerState.progress.maxPlayTime > 0) {
            const formatted = formatPlayTime2(playerState.progress.maxPlayTime)
            // Always update canonical track entity in memory
            const canonical = entityStore.upsertTrack(active.musicInfo)
            entityStore.updateTrackInterval(canonical, formatted)
            // Only persist duration back to library playlists (never roam, download, or online queues!)
            const activeOrigin = active.playLater
              ? inferQueueOriginFromLegacy(active.listId, active.source)
              : (playerState.queueOrigin ?? inferQueueOriginFromLegacy(active.listId, active.source))
            if (isLibraryOrigin(activeOrigin) && activeOrigin.playlistId) {
              void updateListMusic(activeOrigin.playlistId, canonical)
            }
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerPlaying', () => {
          clearBufferTimeout()
          if (restorePlayTime > 0) {
            const target = restorePlayTime
            restorePlayTime = 0
            setCurrentTime(target)
          }
        })
      )
      unregistered.add(
        playerEvent.on('playerWaiting', () => {
          startBuffering()
        })
      )
      unregistered.add(
        playerEvent.on('playerEmptied', () => {
          clearBufferTimeout()
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          // restorePlayTime = playProgress.nowPlayTime
          seekTo((restorePlayTime = playerState.progress.nowPlayTime))
          // setMaxplayTime(playProgress.maxPlayTime)
          clearBufferTimeout()
        })
      )
      let documentHidden = getDocumentHidden()
      unregistered.add(
        playerEvent.on('progressChanged', (progress, old) => {
          if (documentHidden) return
          if (Math.abs(progress.progress - old.progress) > 0.01) {
            console.log('activePlayProgressTransition')
            playerEvent.activePlayProgressTransition()
          }
        })
      )

      unregistered.add(
        onTimeupdate(() => {
          setNowPlayTime(getCurrentTime())
        })
      )

      let currentPlayProgress = 0
      unregistered.add(
        onVisibilityChange((hidden) => {
          documentHidden = hidden
          if (documentHidden) {
            currentPlayProgress = playerState.progress.progress
          } else if (Math.abs(playerState.progress.progress - currentPlayProgress) > 0.01) {
            playerEvent.activePlayProgressTransition()
          }
        })
      )
    })
  })
}
