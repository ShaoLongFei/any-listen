import { formatPlayTime2 } from '@koda/common/utils'

import { lyricSnapshotConsumer } from '@/modules/lyric/snapshotSync'
import { lyricWindowSnapshotEvent } from '@/shared/ipc/app/event'
import { playerEvent as playerEventRemote } from '@/shared/ipcMain/event'

import * as commit from './commit'
import { playerEvent } from './event'

export const applySnapshotToPlayerStore = (
  snapshot: Koda.DesktopLyric.LyricWindowSnapshot,
  interpolatedTimeMs: number
): void => {
  const summary = snapshot.trackSummary
  const lyric = snapshot.lyric
  if (summary) {
    commit.setMusicInfo({
      id: summary.id,
      name: summary.name,
      singer: summary.singer,
      album: summary.albumName,
      pic: summary.coverUrl,
      ...(lyric
        ? {
            lrc: lyric.lyric,
            tlrc: lyric.tlyric ?? null,
            rlrc: lyric.rlyric ?? null,
            awlrc: lyric.awlyric ?? null,
          }
        : {
            lrc: null,
            tlrc: null,
            rlrc: null,
            awlrc: null,
          }),
    })
  } else {
    commit.setMusicInfo(null)
  }

  const isPlaying = snapshot.playbackStatus === 'playing'
  commit.setPlayerPlaying(isPlaying)
  commit.setPlaying(isPlaying || snapshot.playbackStatus === 'loading' || snapshot.playbackStatus === 'buffering')
  commit.setPlaybackRate(snapshot.playbackRate)

  const nowPlayTime = Math.max(0, interpolatedTimeMs / 1000)
  const maxPlayTime =
    summary?.durationMs != null && summary.durationMs > 0 ? summary.durationMs / 1000 : 0
  commit.setProgress({
    nowPlayTime,
    maxPlayTime,
    progress: maxPlayTime > 0 ? Math.min(1, nowPlayTime / maxPlayTime) : 0,
    nowPlayTimeStr: formatPlayTime2(nowPlayTime),
    maxPlayTimeStr: formatPlayTime2(maxPlayTime),
  })
}

export const registerPlayerRemoteEvent = () => {
  let preStatus: Koda.IPCPlayer.PlayerStatus = 'stopped'

  // Legacy discrete event fallback (ignored for lyric/playback driving once monotonic snapshots are active).
  const unsubLegacy = playerEventRemote.on((action): void => {
    if (lyricSnapshotConsumer.rev > 0) {
      // Only honor non-snapshot UI cosmetics (statusText / progress bar tick) when snapshots are active.
      if (action.action === 'statusText') {
        commit.setStatusText(action.data)
      } else if (action.action === 'progress') {
        commit.setProgress(action.data)
      }
      return
    }

    switch (action.action) {
      case 'status': {
        if (preStatus === action.data[0]) {
          commit.setPlaying(action.data[1])
        } else {
          preStatus = action.data[0]
          switch (preStatus) {
            case 'playing':
              playerEvent.playerPlaying()
              playerEvent.play()
              break
            case 'paused':
              playerEvent.playerPause()
              playerEvent.pause()
              break
            case 'ended':
              playerEvent.playerEnded()
              break
            case 'error':
              playerEvent.playerError()
              playerEvent.error()
              break
            case 'stopped':
              playerEvent.playerStop()
              playerEvent.stop()
              break
            case 'loading':
              playerEvent.playerLoadstart()
              break
            case 'buffering':
              playerEvent.playerWaiting()
              playerEvent.pause()
              break
          }
        }
        break
      }
      case 'musicChanged':
        playerEvent.musicChanged(action.data.index, action.data.historyIndex, action.data.lastTrackId)
        break
      case 'picUpdated':
        playerEvent.picUpdated(action.data)
        break
      case 'lyricOffsetUpdated':
        playerEvent.lyricOffsetUpdated(action.data)
        break
      case 'lyricText':
        break
      case 'lyricUpdated':
        playerEvent.lyricUpdated(action.data)
        break
      case 'musicInfoUpdated':
        commit.setMusicInfo(action.data)
        break
      case 'playInfoUpdated':
        break
      case 'playbackRate':
        commit.setPlaybackRate(action.data)
        break
      case 'progress':
        commit.setProgress(action.data)
        break
      case 'statusText':
        commit.setStatusText(action.data)
        break
    }
  })

  // Note: `lyric/init.ts` drives `lyricSnapshotConsumer.apply()` and calls `applySnapshotToPlayerStore`.
  // Register a passive listener here only if `lyric/init.ts` has not mounted yet.
  const unsubSnapshot = lyricWindowSnapshotEvent.on(() => {})

  return () => {
    unsubLegacy()
    unsubSnapshot()
  }
}
