/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { LIST_IDS } from '@any-listen/common/constants'

import { executeLocalCommand } from '@/modules/command/actions'
import { addInfo } from '@/modules/dislikeList/actions'
import { addListMusics, removeListMusics } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { releasePlayer } from '@/plugins/player'
import { parseInterval } from '@/shared'
import { saveTrackSourcePreference } from '@/shared/ipc/music'

import { consumeRandomSuccessor } from '../preparation'
import * as commit from './commit'
import { playerEvent } from './event'
import { setPlayListMusicPlayed, setPlayListMusicUnplayedAll } from './listRemoteAction'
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
  clearRandomNextCache,
  createRandomNextCache,
  peekNextTrack,
  resolveNextTrack,
  resolvePrevTrack,
  type QueueNavDecision,
} from './queueNavigation'
import { playerState } from './state'

export type { OnlineListMetaInfo }
export { checkCollectMusic, loadImageUrl, loadMusicLyric }

const randomNextCache = createRandomNextCache()
let skipNextRegistered = false
const ensureSkipNextHandler = () => {
  if (skipNextRegistered) return
  skipNextRegistered = true
  playbackDriver.setSkipNextHandler((isAuto) => skipNext(isAuto))
}

export const setMusicUrl = (musicInfo: AnyListen.Music.MusicInfo, isRefresh?: boolean) => {
  ensureSkipNextHandler()
  playbackDriver.requestMusicUrl(musicInfo, isRefresh)
}

export const switchCurrentTrackSource = async (
  candidate: AnyListen.Music.MusicInfoOnline,
  options: { rememberPreference?: boolean } = {}
): Promise<void> => {
  ensureSkipNextHandler()
  const current = playerState.playMusicInfo
  if (!current) return
  const resumeTime = playerState.progress.nowPlayTime
  const rememberPreference = Boolean(options.rememberPreference)

  if (rememberPreference) {
    await saveTrackSourcePreference({
      track: { name: current.musicInfo.name, singer: current.musicInfo.singer },
      candidate,
    }).catch(() => {})
  }

  const nextPlayMusicInfo: AnyListen.Player.PlayMusicInfo = {
    ...current,
    musicInfo: candidate,
  }
  commit.setActiveQuality(null)
  commit.setPlayMusicInfo(nextPlayMusicInfo)
  commit.updatePlayListMusic([nextPlayMusicInfo])
  commit.setMusicInfo({
    id: candidate.id,
    name: candidate.name,
    singer: candidate.singer,
    album: candidate.meta.albumName,
    ...(candidate.meta.picUrl ? { pic: candidate.meta.picUrl } : {}),
  })
  playbackDriver.switchTrackSource(candidate, {
    bypassPreference: !rememberPreference,
    resumeTime,
  })
}

export const setPlayMusicInfo = (
  info: AnyListen.Player.PlayMusicInfo | null,
  index?: number | null,
  historyListIndex = -1
) => {
  const oldInfo = playerState.playMusicInfo
  const oldHistoryIdx = playerState.playInfo.historyIndex
  if (info) {
    commit.setActiveQuality(null)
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
    commit.setActiveQuality(null)
    commit.setPlayMusicInfo(null)
    commit.setMusicInfo(null)
    commit.updatePlayIndex(-1, -1, null)
  }
  if (oldInfo && !oldInfo.playLater && settingState.setting['player.togglePlayMethod'] == 'random') {
    if (!oldInfo.played) void setPlayListMusicPlayed([oldInfo.itemId])
    if (
      oldInfo.listId == playerState.playInfo?.listId &&
      oldHistoryIdx < 0 &&
      playerState.playHistoryList.at(-1)?.id != oldInfo.itemId
    ) {
      void addPlayHistoryList([{ id: oldInfo.itemId, time: Date.now() }])
    }
  }
}

export const resetRandomNextMusicInfo = () => {
  clearRandomNextCache(randomNextCache)
}

const handlePlay = () => {
  ensureSkipNextHandler()
  resetRandomNextMusicInfo()
  const playMusicInfo = playerState.playMusicInfo
  if (!playMusicInfo) return
  playbackDriver.startTrackPlayback(playMusicInfo.musicInfo)
}

const handlePlayMusicInfo = (info: AnyListen.Player.PlayMusicInfo, historyListIndex = -1) => {
  setPlayMusicInfo(info, null, historyListIndex)
  handlePlay()
}

const handleToggleStop = () => {
  stop()
  setPlayMusicInfo(null)
}

const { playList, playOnlineList } = createPlaylistLoader({ setPlayMusicInfo, handlePlay })
export { playList, playOnlineList }

export const playIndex = (index: number, historyListIndex = -1) => {
  commit.setPlaying(true)
  handlePlayMusicInfo(playerState.playList[index], historyListIndex)
}

export const playId = (id: string, historyListIndex = -1) => {
  const target = playerState.playList.find((m) => m.itemId == id)
  if (!target) return
  commit.setPlaying(true)
  handlePlayMusicInfo(target, historyListIndex)
}

export const getNextPlayMusicInfo = async (): Promise<AnyListen.Player.PlayMusicInfo | null> => {
  return peekNextTrack(playerState, settingState.setting['player.togglePlayMethod'], randomNextCache)
}

const applyNavDecision = (decision: QueueNavDecision) => {
  if (decision.kind !== 'stop_after_current' && decision.clearPlayedStop) {
    commit.setPlayedStop(false)
  }
  switch (decision.kind) {
    case 'play':
      handlePlayMusicInfo(decision.info, decision.historyIndex)
      if (decision.resetPlayed) void setPlayListMusicUnplayedAll()
      break
    case 'stop_after_current':
      playerEvent.pause()
      playbackDriver.handlePauseCommand()
      break
    case 'toggle_stop':
      handleToggleStop()
      break
    case 'idle_end':
      if (!playerState.playerPlaying) playbackDriver.handleQueueEnded()
      break
    case 'noop':
      break
  }
}

export const skipNext = async (isAutoSkip = false): Promise<void> => {
  const decision = resolveNextTrack(playerState, {
    mode: settingState.setting['player.togglePlayMethod'],
    isAutoSkip,
    audioPrefetch: Boolean(settingState.setting['player.audioPrefetch']),
    consumePrefetchedRandom: () => consumeRandomSuccessor() ?? null,
    cache: randomNextCache,
  })
  applyNavDecision(decision)
}

export const skipPrev = async (isAutoSkip = false): Promise<void> => {
  const decision = resolvePrevTrack(playerState, {
    mode: settingState.setting['player.togglePlayMethod'],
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
  commit.setPlayMusicInfo(null)
  commit.setMusicInfo(null)
  commit.updatePlayIndex(-1, -1, null)
  await releasePlayer()
}
