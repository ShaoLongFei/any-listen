import { createPlayMusicInfoList } from '@koda/common/tools'

import { showMusicCommentModal } from '@/components/apis/musicCommentModal'

import * as commit from './commit'
import { playerEvent } from './event'
import { addPlayListMusic } from './listRemoteAction'
import { playerState } from './state'

export const initPlayList = (list: Koda.Player.PlayMusicInfo[]) => {
  commit.setPlayListMusic(list)
}

export {
  setPlayHistoryList as initPlayHistoryList,
  setDislikeIds,
  setIsLinkedList,
  setMaxPlayTime,
  setNowPlayTime,
  setPlayerPlaying,
  setPlayListId,
  setQueueOrigin,
  setQueueBuckets,
  addUpNextMusic,
  clearUpNext,
  ensureShuffleOrder,
  resetShuffleOrder,
  advanceShuffleCycle,
  clearShuffleOrder,
  setPlaybackRate as setStatePlaybackRate,
  setVolume as setStateVolume,
  setVolumeMute as setStateVolumeMute,
  setStatusText,
  updatePlayHistoryIndex,
  setMusicInfo,
  updatePlayIndex,
  initPlayInfo,
  setInited,
} from './commit'

export {
  addPlayListMusic,
  registerRemoteListAction,
  removePlayListMusic,
  setPlayListMusic,
  setPlayListMusicPlayed,
  setPlayListMusicUnplayed,
  setPlayListMusicUnplayedAll,
  updatePlayListMusic,
  updatePlayListMusicPos,
} from './listRemoteAction'

export {
  getMusicPicDelay,
  getPlayInfo,
  registerLocalPlayerAction,
  registerRemoteHistoryListAction,
  registerRemotePlayerAction,
} from './playerRemoteAction'

export {
  collectMusic,
  dislikeMusic,
  pause,
  play,
  playId,
  playIndex,
  playList,
  playOnlineList,
  playQueueWithOrigin,
  release,
  seekTo,
  setCollectStatus,
  setLyricOffset,
  setMusicUrl,
  setPlaybackRate,
  setPlayMusicInfo,
  setVolume,
  setVolumeMute,
  skipNext,
  skipPrev,
  stop,
  togglePlay,
  uncollectMusic,
  checkCollectMusic,
} from './playerActions'

const ADD_PLAY_LATER_WAIT_TIMEOUT_MS = 5_000

/**
 * Add tracks into the explicit `upNext` play-next bucket.
 * Fixed P0 concurrent out-of-bounds & hanging Promise bugs:
 * - Guards exact length before comparing itemIds (never throws TypeError on longer concurrent batches).
 * - Cleans up listener and settles reliably on error, match, or timeout (never hangs indefinitely).
 */
export const addPlayLaterMusic = async (
  musicInfos: Koda.Music.MusicInfo[],
  listId: string,
  source: Koda.Player.SourceType = 'local',
  isTop = false
): Promise<void> => {
  if (!musicInfos.length) return

  const list = createPlayMusicInfoList({
    musicInfos,
    listId,
    source,
    playLater: true,
  })
  const expectedIds = list.map((item) => item.itemId)

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      unsub()
      if (timeoutId !== null) {
        clearTimeout(timeoutId)
        timeoutId = null
      }
    }
    const finishResolve = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const finishReject = (err: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err instanceof Error ? err : new Error(String(err)))
    }

    const unsub = playerEvent.on('playListMusicAdded', (_pos, addedList) => {
      if (addedList.length !== expectedIds.length) return
      if (addedList.every((m, i) => expectedIds[i] === m.itemId)) {
        finishResolve()
      }
    })

    let timeoutId: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timeoutId = null
      // Prevent forever-hanging Promises if a remote echo was superseded or dropped.
      finishResolve()
    }, ADD_PLAY_LATER_WAIT_TIMEOUT_MS)

    const pos = isTop ? 0 : playerState.upNext.length
    void addPlayListMusic({ musics: list, pos }).catch((err: unknown) => {
      finishReject(err)
    })
  })
}

export const sendCreatedEvent = () => {
  playerEvent.created()
}

export {
  getHasMediaDevicePermission,
  getMediaDeviceIdSetting,
  saveMediaDeviceIdSetting,
  setHasMediaDevicePermission,
  getMediaDevices,
} from './mediaDevice'

export const showMusicComment = async () => {
  const musicInfo = playerState.playMusicInfo?.musicInfo
  if (!musicInfo) return
  await showMusicCommentModal(musicInfo, () => {
    return playerState.playMusicInfo?.musicInfo || null
  })
}
