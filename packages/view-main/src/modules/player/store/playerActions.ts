import { LIST_IDS } from '@koda/common/constants'

import { executeLocalCommand } from '@/modules/command/actions'
import { addInfo } from '@/modules/dislikeList/actions'
import { addListMusics, removeListMusics } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { cancelCrossfade, releasePlayer } from '@/plugins/player'
import { parseInterval } from '@/shared'

import * as commit from './commit'
import { playerEvent } from './event'
import {
  buildPlayerMusicInfo,
  checkCollectMusic,
  hydrateTrackMetadata,
  loadImageUrl,
  loadMusicLyric,
  resetMetadataGeneration,
} from './metadataLoader'
import { playbackDriver } from './playbackDriver'
import { addPlayHistoryList } from './playerRemoteAction'
import { createPlaylistLoader, type OnlineListMetaInfo } from './playlistLoader'
import {
  peekNextTrack,
  resolveNextTrack,
  resolvePrevTrack,
  type QueueNavDecision,
} from './queueNavigation'
import { playerState } from './state'

export type { OnlineListMetaInfo }
export { checkCollectMusic, loadImageUrl, loadMusicLyric }

let skipNextRegistered = false
const ensureSkipNextHandler = () => {
  if (skipNextRegistered) return
  skipNextRegistered = true
  playbackDriver.setSkipNextHandler((isAuto, isErrorSkip) => skipNext(isAuto, isErrorSkip))
}

export const setMusicUrl = (musicInfo: Koda.Music.MusicInfo, isRefresh?: boolean) => {
  ensureSkipNextHandler()
  playbackDriver.requestMusicUrl(musicInfo, isRefresh)
}

export const setPlayMusicInfo = (
  info: Koda.Player.PlayMusicInfo | null,
  index?: number | null,
  historyListIndex = -1
) => {
  const oldInfo = playerState.playMusicInfo
  const oldHistoryIdx = playerState.playInfo.historyIndex
  if (info) {
    commit.setPlayMusicInfo(info)
    commit.setMusicInfo(buildPlayerMusicInfo(info.musicInfo))
    hydrateTrackMetadata(info)
    playerEvent.setProgress(0, parseInterval(info.musicInfo.interval))
    const idx = index == null ? playerState.playList.findIndex((m) => m.itemId == info.itemId) : index
    historyListIndex =
      historyListIndex >= 0 && info.itemId == playerState.playHistoryList[historyListIndex]?.id ? historyListIndex : -1
    if (info.playLater) {
      commit.updatePlayIndex(idx, historyListIndex)
      playerEvent.musicChanged(idx, historyListIndex)
    } else {
      commit.updatePlayIndex(idx, historyListIndex, info.musicInfo.id)
      playerEvent.musicChanged(idx, historyListIndex, info.musicInfo.id)
    }
  } else {
    resetMetadataGeneration()
    playbackDriver.handleTrackChanged(null)
    commit.setPlayMusicInfo(null)
    commit.setMusicInfo(null)
    commit.updatePlayIndex(-1, -1, null)
  }

  // Record played track into history stack during random playback without IPC `played` flag write amplification.
  if (oldInfo && !oldInfo.playLater && settingState.setting['player.togglePlayMethod'] == 'random') {
    if (
      oldInfo.listId == playerState.playInfo.listId &&
      oldHistoryIdx < 0 &&
      playerState.playHistoryList.at(-1)?.id != oldInfo.itemId
    ) {
      void addPlayHistoryList([{ id: oldInfo.itemId, time: Date.now() }])
    }
  }
}

export const resetRandomNextMusicInfo = () => {
  if (settingState.setting['player.togglePlayMethod'] === 'random') {
    commit.resetShuffleOrder()
  }
}

const handlePlay = (fromErrorSkip = false) => {
  ensureSkipNextHandler()
  if (settingState.setting['player.togglePlayMethod'] === 'random') {
    commit.ensureShuffleOrder()
  }
  const playMusicInfo = playerState.playMusicInfo
  if (!playMusicInfo) return
  playbackDriver.startTrackPlayback(playMusicInfo.musicInfo, fromErrorSkip)
}

const handlePlayMusicInfo = (info: Koda.Player.PlayMusicInfo, historyListIndex = -1, fromErrorSkip = false) => {
  setPlayMusicInfo(info, null, historyListIndex)
  handlePlay(fromErrorSkip)
}

const handleToggleStop = () => {
  stop()
  setPlayMusicInfo(null)
}

const { playQueueWithOrigin, playList, playOnlineList } = createPlaylistLoader({ setPlayMusicInfo, handlePlay })
export { playQueueWithOrigin, playList, playOnlineList }

export const playIndex = (index: number, historyListIndex = -1) => {
  const target = playerState.playList[index]
  if (!target) return
  commit.setPlaying(true)
  handlePlayMusicInfo(target, historyListIndex)
}

export const playId = (id: string, historyListIndex = -1) => {
  const target =
    playerState.upNext.find((m) => m.itemId == id) ??
    playerState.items.find((m) => m.itemId == id)
  if (!target) return
  commit.setPlaying(true)
  handlePlayMusicInfo(target, historyListIndex)
}

export const getNextPlayMusicInfo = async (): Promise<Koda.Player.PlayMusicInfo | null> => {
  const mode = settingState.setting['player.togglePlayMethod']
  if (mode === 'random') {
    commit.ensureShuffleOrder()
  }
  return peekNextTrack(playerState, mode)
}

const applyNavDecision = (decision: QueueNavDecision, isErrorSkip = false) => {
  if (decision.kind !== 'stop_after_current' && decision.clearPlayedStop) {
    commit.setPlayedStop(false)
  }
  switch (decision.kind) {
    case 'play':
      if (decision.wrappedCycle && settingState.setting['player.togglePlayMethod'] === 'random') {
        commit.advanceShuffleCycle(decision.info.itemId, playerState.currentItemId)
      }
      handlePlayMusicInfo(decision.info, decision.historyIndex, isErrorSkip)
      break
    case 'stop_after_current':
      cancelCrossfade(false)
      playerEvent.pause()
      playbackDriver.handlePauseCommand()
      break
    case 'toggle_stop':
      handleToggleStop()
      break
    case 'idle_end':
      cancelCrossfade(false)
      if (!playerState.playerPlaying) playbackDriver.handleQueueEnded()
      break
    case 'noop':
      cancelCrossfade(false)
      break
  }
}

export const skipNext = async (isAutoSkip = false, isErrorSkip = false): Promise<void> => {
  const mode = settingState.setting['player.togglePlayMethod']
  if (mode === 'random') {
    commit.ensureShuffleOrder()
  }
  const decision = resolveNextTrack(playerState, {
    mode,
    isAutoSkip,
    isErrorSkip,
  })
  applyNavDecision(decision, isErrorSkip)
}

export const skipPrev = async (isAutoSkip = false): Promise<void> => {
  const mode = settingState.setting['player.togglePlayMethod']
  if (mode === 'random') {
    commit.ensureShuffleOrder()
  }
  const decision = resolvePrevTrack(playerState, {
    mode,
    isAutoSkip,
  })
  applyNavDecision(decision)
}

export const play = () => {
  ensureSkipNextHandler()
  playbackDriver.handlePlayCommand()
}

export const pause = () => {
  playbackDriver.handlePauseCommand()
}

export const stop = () => {
  playbackDriver.handleStopCommand()
}

export const togglePlay = () => {
  if (playerState.playing) pause()
  else play()
}

export const collectMusic = async () => {
  if (!playerState.playMusicInfo) return
  return addListMusics(LIST_IDS.LOVE, [playerState.playMusicInfo.musicInfo])
}

export const uncollectMusic = () => {
  if (!playerState.playMusicInfo) return
  void removeListMusics(LIST_IDS.LOVE, [playerState.playMusicInfo.musicInfo.id])
}

export const dislikeMusic = async () => {
  if (!playerState.playMusicInfo) return
  const minfo = playerState.playMusicInfo.musicInfo
  await addInfo([{ name: minfo.name, singer: minfo.singer }])
  await skipNext()
}

export const seekTo = (time: number) => {
  playerEvent.setProgress(time)
}

export const setLyricOffset = (offset: number) => {
  playerEvent.setLyricOffset(offset)
}

export const setPlaybackRate = (rate: number) => {
  playerEvent.setPlaybackRate(rate)
}

export const setVolume = (value: number) => {
  playerEvent.setVolume(value)
}

export const setVolumeMute = (value: boolean) => {
  void executeLocalCommand('muteToggle', value)
}

export const setCollectStatus = (status: boolean) => {
  commit.setMusicInfo({ collect: status })
}

export const release = async () => {
  stop()
  resetMetadataGeneration()
  playbackDriver.handleTrackChanged(null)
  commit.clearShuffleOrder()
  commit.setPlayMusicInfo(null)
  commit.setMusicInfo(null)
  commit.updatePlayIndex(-1, -1, null)
  await releasePlayer()
}
