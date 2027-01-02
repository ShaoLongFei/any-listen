import { playerEvent } from '@/modules/player/store/event'
import { applySnapshotToPlayerStore } from '@/modules/player/store/playerRemoteEvent'
import { playerState } from '@/modules/player/store/state'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import { createUnsubscriptionSet } from '@/shared'
import { lyricWindowSnapshotEvent } from '@/shared/ipc/app/event'

import { onWinMainIPCConnected, onWinMainIPCDisconnected } from '../app/shared'
import * as lyric from './lyric'
import { buildLyricConfig, setOptions } from './lyric'
import { lyricSnapshotConsumer } from './snapshotSync'
import { getPlayerCurrentTime, setOffset } from './store/action'

const resolveCurrentTimeMs = async (): Promise<number> => {
  if (lyricSnapshotConsumer.currentSnapshot) {
    return lyricSnapshotConsumer.getInterpolatedTimeMs()
  }
  return (await getPlayerCurrentTime()) * 1000
}

const syncTimeFromCurrentSource = async () => {
  const currentTimeMs = await resolveCurrentTimeMs()
  if (playerState.playerPlaying) lyric.play(currentTimeMs)
  else lyric.setTime(currentTimeMs)
}

const applyLyricContent = (
  lyricInfo?: Omit<Koda.Music.LyricInfo, 'id' | 'name' | 'singer' | 'interval'> | Koda.DesktopLyric.LyricSnapshotContent | null
) => {
  if (!playerState.musicInfo.id) {
    lyric.stop()
    return
  }
  const source = lyricInfo ?? {
    lyric: playerState.musicInfo.lrc ?? '',
    tlyric: playerState.musicInfo.tlrc,
    rlyric: playerState.musicInfo.rlrc,
    awlyric: playerState.musicInfo.awlrc,
  }
  if (!source.lyric) {
    lyric.stop()
    return
  }

  const extendedLyrics: string[] = []
  if (settingState.setting['player.isShowLyricRoma'] && source.rlyric) {
    extendedLyrics.push(source.rlyric)
  }
  if (settingState.setting['player.isShowLyricTranslation'] && source.tlyric) {
    extendedLyrics.push(source.tlyric)
  }
  if (settingState.setting['player.isSwapLyricTranslationAndRoma']) {
    extendedLyrics.reverse()
  }
  lyric.setLyric(
    settingState.setting['player.isPlayAwlrc'] && source.awlyric ? source.awlyric : source.lyric,
    extendedLyrics
  )
}

const handleSnapshot = (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => {
  const result = lyricSnapshotConsumer.apply(snapshot)
  if (!result.accepted) return

  applySnapshotToPlayerStore(result.snapshot, result.interpolatedTimeMs)

  if (!result.snapshot.trackSummary || result.snapshot.playbackStatus === 'stopped') {
    lyric.stop()
    if (result.offsetChanged) {
      lyric.setOffset(result.snapshot.offsetMs)
      setOffset(result.snapshot.offsetMs)
    }
    if (result.rateChanged) {
      lyric.setPlaybackRate(result.snapshot.playbackRate)
    }
    return
  }

  if (result.lyricChanged) {
    applyLyricContent(result.snapshot.lyric)
  }

  // Apply offset AFTER setLyric because LinePlayer._initTag() resets offset from embedded LRC tags on setLyric.
  if (result.offsetChanged || result.lyricChanged) {
    lyric.setOffset(result.snapshot.offsetMs)
    setOffset(result.snapshot.offsetMs)
  }
  if (result.rateChanged) {
    lyric.setPlaybackRate(result.snapshot.playbackRate)
  }

  const shouldResyncPlayback =
    result.trackChanged ||
    result.lyricChanged ||
    result.statusChanged ||
    result.rateChanged ||
    result.offsetChanged ||
    result.timeJumped

  if (result.snapshot.playbackStatus === 'playing') {
    if (shouldResyncPlayback) {
      lyric.play(result.interpolatedTimeMs)
    }
  } else {
    lyric.pause()
    if (shouldResyncPlayback) {
      lyric.setTime(result.interpolatedTimeMs)
    }
  }
}

const watchSettings = [
  'player.isShowLyricTranslation',
  'player.isShowLyricRoma',
  'player.isSwapLyricTranslationAndRoma',
  'player.isPlayAwlrc',
] satisfies Array<keyof Koda.AppSetting>

const unregistered = createUnsubscriptionSet()
export const initLyric = () => {
  let lyricEngineReady = false
  let pendingSnapshot: Koda.DesktopLyric.LyricWindowSnapshot | null = null

  // Buffer snapshots that arrive during the async `getSetting()` startup handshake so the initial snapshot is never dropped.
  lyricWindowSnapshotEvent.on((snapshot) => {
    if (!lyricEngineReady) {
      if (
        Number.isInteger(snapshot.rev) &&
        snapshot.rev > 0 &&
        (!pendingSnapshot || snapshot.rev > pendingSnapshot.rev)
      ) {
        pendingSnapshot = snapshot
      }
      return
    }
    handleSnapshot(snapshot)
  })

  onWinMainIPCDisconnected(() => {
    lyricEngineReady = false
    pendingSnapshot = null
    lyric.stop()
    lyricSnapshotConsumer.reset()
    unregistered.clear()
  })
  onWinMainIPCConnected(() => {
    // Reset consumer rev floor on fresh IPC handshake (covers Desktop/Web view-main reload within heartbeat window).
    lyricEngineReady = false
    pendingSnapshot = null
    lyricSnapshotConsumer.reset()
  })
  settingEvent.on('inited', () => {
    lyricSnapshotConsumer.reset()
    unregistered.register((subscriptions) => {
      subscriptions.add(lyric.initLyric())

      subscriptions.add(
        settingEvent.on('updated', (keys) => {
          if (watchSettings.some((k) => keys.includes(k))) {
            applyLyricContent(lyricSnapshotConsumer.currentSnapshot?.lyric)
            if (lyricSnapshotConsumer.currentSnapshot) {
              lyric.setOffset(lyricSnapshotConsumer.currentSnapshot.offsetMs)
              setOffset(lyricSnapshotConsumer.currentSnapshot.offsetMs)
            }
            void syncTimeFromCurrentSource()
          }
          if (
            keys.includes('desktopLyric.mode') ||
            keys.includes('desktopLyric.classic.showExtendedLyrics') ||
            keys.includes('desktopLyric.multiLine.direction')
          ) {
            setOptions(buildLyricConfig())
            void syncTimeFromCurrentSource()
          }
        })
      )

      // Initial hydration fallback before the first monotonic snapshot arrives.
      subscriptions.add(
        playerEvent.on('inited', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          applyLyricContent()
          lyric.setPlaybackRate(playerState.playbackRate)
          void syncTimeFromCurrentSource()
        })
      )
      subscriptions.add(
        playerEvent.on('lyricUpdated', (lyricInfo) => {
          if (lyricSnapshotConsumer.rev > 0) return
          applyLyricContent(lyricInfo)
          void syncTimeFromCurrentSource()
        })
      )
      subscriptions.add(
        playerEvent.on('lyricOffsetUpdated', (offset) => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.setOffset(offset)
          setOffset(offset)
          void syncTimeFromCurrentSource()
        })
      )
      subscriptions.add(
        playerEvent.on('playbackRateUpdated', (rate) => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.setPlaybackRate(rate)
          void syncTimeFromCurrentSource()
        })
      )
      subscriptions.add(
        playerEvent.on('musicChanged', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.stop()
        })
      )
      subscriptions.add(
        playerEvent.on('play', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          void syncTimeFromCurrentSource()
        })
      )
      subscriptions.add(
        playerEvent.on('pause', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.pause()
        })
      )
      subscriptions.add(
        playerEvent.on('stop', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.stop()
        })
      )
      subscriptions.add(
        playerEvent.on('error', () => {
          if (lyricSnapshotConsumer.rev > 0) return
          lyric.pause()
        })
      )
    })

    lyricEngineReady = true
    if (pendingSnapshot) {
      const buffered = pendingSnapshot
      pendingSnapshot = null
      handleSnapshot(buffered)
    }
  })
}
