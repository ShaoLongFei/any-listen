import { createPlayMusicInfoList } from '@any-listen/common/tools'

import { onRelease } from '@/modules/app/shared'
import { onPlayerCreated } from '@/modules/player/shared'
import {
  addPlayListMusic,
  collectMusic,
  dislikeMusic,
  playList as startPlayList,
  removePlayListMusic,
  skipNext,
  togglePlay,
  uncollectMusic,
} from '@/modules/player/store/actions'
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'
import { settingState } from '@/modules/setting/store/state'
import { onTimeupdate } from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'
import { roamFeedback, roamGetProfile, roamNextBatch, roamStart } from '@/shared/ipc/player'

const ROAM_LIST_PREFIX = 'roam:'
const REPLENISH_THRESHOLD = 4
const BATCH_SIZE = 14

export const isRoamListId = (listId: string | null | undefined): listId is string => {
  return Boolean(listId && listId.startsWith(ROAM_LIST_PREFIX))
}

export const roamState = $state({
  sessionId: '',
  mode: 'default' as AnyListen.IPCPlayer.RoamMode,
  loading: false,
  replenishing: false,
  error: '',
  seedSummary: '',
  degraded: false,
  pivotedNotice: '',
  profile: null as AnyListen.IPCPlayer.RoamProfileSummary | null,
  selectedColdTags: [] as string[],
  reasonByTrackId: {} as Record<string, AnyListen.IPCPlayer.RoamTrackReason>,
})

let pivotNoticeTimer: ReturnType<typeof setTimeout> | null = null
let activeTrackTracker: {
  trackId: string
  musicInfo: AnyListen.Music.MusicInfo | null
  listenedSec: number
  durationSec: number
  lastTime: number
  isRoam: boolean
  reported: boolean
} = {
  trackId: '',
  musicInfo: null,
  listenedSec: 0,
  durationSec: 0,
  lastTime: 0,
  isRoam: false,
  reported: false,
}

const flashPivotNotice = (text: string) => {
  roamState.pivotedNotice = text
  if (pivotNoticeTimer) clearTimeout(pivotNoticeTimer)
  pivotNoticeTimer = setTimeout(() => {
    roamState.pivotedNotice = ''
    pivotNoticeTimer = null
  }, 4200)
}

const registerTrackReasons = (items: AnyListen.IPCPlayer.RoamTrackItem[]) => {
  const next = { ...roamState.reasonByTrackId }
  for (const item of items) {
    next[item.musicInfo.id] = item.reason
  }
  // Keep map bounded
  const keys = Object.keys(next)
  if (keys.length > 240) {
    for (const oldKey of keys.slice(0, keys.length - 180)) {
      delete next[oldKey]
    }
  }
  roamState.reasonByTrackId = next
}

export const getTrackRoamReason = (musicId: string | null | undefined): AnyListen.IPCPlayer.RoamTrackReason | null => {
  if (!musicId) return null
  return roamState.reasonByTrackId[musicId] ?? null
}

export const loadRoamProfile = async (): Promise<AnyListen.IPCPlayer.RoamProfileSummary | null> => {
  try {
    const profile = await roamGetProfile()
    roamState.profile = profile
    if (!roamState.selectedColdTags.length && profile.preferredColdTags.length) {
      roamState.selectedColdTags = [...profile.preferredColdTags]
    }
    return profile
  } catch {
    return null
  }
}

export const toggleColdTag = (tag: string) => {
  const idx = roamState.selectedColdTags.indexOf(tag)
  if (idx >= 0) {
    roamState.selectedColdTags = roamState.selectedColdTags.filter((t) => t !== tag)
  } else if (roamState.selectedColdTags.length < 4) {
    roamState.selectedColdTags = [...roamState.selectedColdTags, tag]
  }
}

export const startRoam = async (options?: {
  mode?: AnyListen.IPCPlayer.RoamMode
  seedTrack?: AnyListen.Music.MusicInfo | null
  coldStartTags?: string[]
}): Promise<boolean> => {
  if (roamState.loading) return false
  const targetMode: AnyListen.IPCPlayer.RoamMode = options?.seedTrack ? 'seed' : options?.mode ?? roamState.mode
  roamState.loading = true
  roamState.error = ''

  try {
    const coldStartTags = options?.coldStartTags ?? (roamState.selectedColdTags.length ? roamState.selectedColdTags : undefined)
    const res = await roamStart({
      mode: targetMode,
      seedTrack: options?.seedTrack ?? null,
      coldStartTags,
    })

    if (!res.tracks.length) {
      roamState.error = '暂时未能生成漫游曲目，请检查网络连接或稍后重试'
      return false
    }

    // Flush/mark previous track reported BEFORE switching sessionId so old session's skip_early
    // never pollutes the brand-new session.
    activeTrackTracker.reported = true

    roamState.sessionId = res.sessionId
    roamState.mode = res.mode
    roamState.seedSummary = res.seedSummary
    roamState.degraded = Boolean(res.degraded)
    registerTrackReasons(res.tracks)

    const listId = `${ROAM_LIST_PREFIX}${res.mode}:${res.sessionId.slice(0, 8)}`
    const musicInfos = res.tracks.map((t) => t.musicInfo)
    await startPlayList(listId, musicInfos, 0, true)
    void loadRoamProfile()
    return true
  } catch (err) {
    roamState.error = err instanceof Error ? err.message : '漫游启动失败，请稍后重试'
    return false
  } finally {
    roamState.loading = false
  }
}

export const switchRoamMode = async (mode: Exclude<AnyListen.IPCPlayer.RoamMode, 'seed'>) => {
  const prevMode = roamState.mode
  roamState.mode = mode
  if (isRoamListId(playerState.playInfo.listId)) {
    const ok = await startRoam({ mode })
    if (!ok) {
      roamState.mode = prevMode
    }
  }
}

export const roamFromCurrentTrack = async () => {
  const current = playerState.playMusicInfo?.musicInfo
  if (!current) return
  await startRoam({ mode: 'seed', seedTrack: current })
}

export const toggleRoamPlay = async () => {
  if (isRoamListId(playerState.playInfo.listId) && playerState.playMusicInfo) {
    togglePlay()
    return
  }
  await startRoam({ mode: roamState.mode })
}

export const roamNext = async () => {
  if (!isRoamListId(playerState.playInfo.listId)) {
    await startRoam({ mode: roamState.mode })
    return
  }
  await skipNext()
}

export const roamLikeCurrent = async () => {
  const cur = playerState.playMusicInfo?.musicInfo
  if (!cur) return
  if (playerState.musicInfo.collect) {
    uncollectMusic()
    return
  }
  await collectMusic()
  const reason = getTrackRoamReason(cur.id)
  void roamFeedback({
    sessionId: roamState.sessionId || undefined,
    musicInfo: cur,
    event: 'like',
    listenedSeconds: Math.round(activeTrackTracker.listenedSec),
    durationSeconds: Math.round(activeTrackTracker.durationSec || playerState.progress.maxPlayTime),
    tags: reason?.tags,
  }).catch(() => {})
}

export const roamDislikeCurrent = async () => {
  const cur = playerState.playMusicInfo?.musicInfo
  if (!cur) return
  if (activeTrackTracker.trackId === cur.id) {
    activeTrackTracker.reported = true
  }
  const reason = getTrackRoamReason(cur.id)
  const fbPromise = roamFeedback({
    sessionId: roamState.sessionId || undefined,
    musicInfo: cur,
    event: 'dislike',
    listenedSeconds: Math.round(activeTrackTracker.listenedSec),
    durationSeconds: Math.round(activeTrackTracker.durationSec || playerState.progress.maxPlayTime),
    tags: reason?.tags,
  }).catch(() => null)

  await dislikeMusic()
  const fb = await fbPromise
  if (fb?.shouldRefreshUpcoming && isRoamListId(playerState.playInfo.listId)) {
    void refreshUpcomingAfterPivot()
  }
}

export const getUpcomingRoamTracks = (
  playList: AnyListen.Player.PlayMusicInfo[],
  playMusicInfo: AnyListen.Player.PlayMusicInfo | null,
  dislikeIds: Set<string>,
  limit = 3
): AnyListen.Music.MusicInfo[] => {
  if (!playList.length) return []
  const regular = playList.filter((m) => !m.playLater && !dislikeIds.has(m.itemId))
  if (!regular.length) return []
  const curIdx = playMusicInfo ? regular.findIndex((m) => m.itemId === playMusicInfo.itemId) : -1
  if (curIdx < 0) return regular.slice(0, limit).map((m) => m.musicInfo)
  return regular.slice(curIdx + 1, curIdx + 1 + limit).map((m) => m.musicInfo)
}

const countRemainingTracks = (): number => {
  const regular = playerState.playList.filter((m) => !m.playLater && !playerState.dislikeIds.has(m.itemId))
  const curItemId = playerState.playMusicInfo?.itemId
  if (settingState.setting['player.togglePlayMethod'] === 'random') {
    return regular.filter((m) => !m.played && m.itemId !== curItemId).length
  }
  const curIdx = curItemId ? regular.findIndex((m) => m.itemId === curItemId) : -1
  if (curIdx < 0) return regular.length
  return Math.max(0, regular.length - 1 - curIdx)
}

const maybeReplenishQueue = async () => {
  const expectedListId = playerState.playInfo.listId
  if (!isRoamListId(expectedListId)) return
  if (!roamState.sessionId || roamState.replenishing || roamState.loading) return
  if (countRemainingTracks() > REPLENISH_THRESHOLD) return

  roamState.replenishing = true
  try {
    const res = await roamNextBatch({
      sessionId: roamState.sessionId,
      batchSize: BATCH_SIZE,
    })
    if (playerState.playInfo.listId !== expectedListId) return
    if (!res.tracks.length) return

    registerTrackReasons(res.tracks)
    const existingIds = new Set(playerState.playList.map((m) => m.musicInfo.id))
    const freshMusicInfos = res.tracks.map((t) => t.musicInfo).filter((m) => !existingIds.has(m.id))
    if (!freshMusicInfos.length) return

    const toAppend = createPlayMusicInfoList({
      musicInfos: freshMusicInfos,
      listId: expectedListId,
      source: 'local',
      playLater: false,
    })
    await addPlayListMusic({
      musics: toAppend,
      pos: playerState.playList.length,
    })
  } catch {
    // Silent retry on next track change
  } finally {
    roamState.replenishing = false
  }
}

const refreshUpcomingAfterPivot = async () => {
  const expectedListId = playerState.playInfo.listId
  if (!isRoamListId(expectedListId) || !roamState.sessionId || roamState.replenishing) return
  roamState.replenishing = true
  try {
    const res = await roamNextBatch({
      sessionId: roamState.sessionId,
      batchSize: BATCH_SIZE,
    })
    if (playerState.playInfo.listId !== expectedListId || !res.tracks.length) return

    registerTrackReasons(res.tracks)
    const curItemId = playerState.playMusicInfo?.itemId
    const curIdx = curItemId ? playerState.playList.findIndex((m) => m.itemId === curItemId) : -1
    const staleItemIds =
      curIdx >= 0
        ? playerState.playList
            .slice(curIdx + 1)
            .filter((m) => !m.playLater)
            .map((m) => m.itemId)
        : []

    if (staleItemIds.length) {
      await removePlayListMusic(staleItemIds)
    }

    const existingIds = new Set(playerState.playList.map((m) => m.musicInfo.id))
    const freshMusicInfos = res.tracks.map((t) => t.musicInfo).filter((m) => !existingIds.has(m.id))
    if (freshMusicInfos.length) {
      const toAppend = createPlayMusicInfoList({
        musicInfos: freshMusicInfos,
        listId: expectedListId,
        source: 'local',
        playLater: false,
      })
      await addPlayListMusic({
        musics: toAppend,
        pos: playerState.playList.length,
      })
    }
    flashPivotNotice('检测到连续切歌，已为你切换一批新口味')
  } catch {
    // Keep existing queue if pivot fails
  } finally {
    roamState.replenishing = false
  }
}

const flushTrackerFeedback = (forcedEvent?: AnyListen.IPCPlayer.RoamFeedbackType) => {
  const tracker = activeTrackTracker
  if (tracker.reported || !tracker.musicInfo) return

  let event: AnyListen.IPCPlayer.RoamFeedbackType | null = forcedEvent ?? null
  if (!event) {
    const ratio = tracker.durationSec > 0 ? tracker.listenedSec / tracker.durationSec : 0
    if (ratio >= 0.8 || (tracker.durationSec === 0 && tracker.listenedSec >= 90)) {
      event = 'complete'
    } else if (tracker.isRoam && tracker.listenedSec >= 1.5 && tracker.listenedSec < 15 && ratio < 0.25) {
      event = 'skip_early'
    } else if (tracker.isRoam && tracker.listenedSec >= 15) {
      event = 'skip_mid'
    }
  }
  if (!event) return

  tracker.reported = true
  const reason = getTrackRoamReason(tracker.musicInfo.id)
  const wasRoam = tracker.isRoam
  void roamFeedback({
    sessionId: wasRoam ? roamState.sessionId || undefined : undefined,
    musicInfo: tracker.musicInfo,
    event,
    listenedSeconds: Math.round(tracker.listenedSec),
    durationSeconds: Math.round(tracker.durationSec),
    tags: reason?.tags,
  })
    .then((res) => {
      if (wasRoam && res?.shouldRefreshUpcoming && isRoamListId(playerState.playInfo.listId)) {
        void refreshUpcomingAfterPivot()
      }
    })
    .catch(() => {})
}

const resetTrackerForCurrent = () => {
  const cur = playerState.playMusicInfo
  activeTrackTracker = {
    trackId: cur?.musicInfo.id ?? '',
    musicInfo: cur?.musicInfo ?? null,
    listenedSec: 0,
    durationSec: playerState.progress.maxPlayTime || 0,
    lastTime: playerState.progress.nowPlayTime || 0,
    isRoam: isRoamListId(playerState.playInfo.listId),
    reported: false,
  }
}

const unregistered = createUnsubscriptionSet()
let bridgeInitialized = false

export const initRoamPlayerBridge = () => {
  if (bridgeInitialized) return
  bridgeInitialized = true
  onRelease(() => {
    unregistered.clear()
    if (pivotNoticeTimer) {
      clearTimeout(pivotNoticeTimer)
      pivotNoticeTimer = null
    }
    bridgeInitialized = false
  })
  onPlayerCreated(() => {
    unregistered.register((unsub) => {
      unsub.add(
        playerEvent.on('musicChanged', () => {
          flushTrackerFeedback()
          resetTrackerForCurrent()
          void maybeReplenishQueue()
        })
      )
      unsub.add(
        playerEvent.on('playerEnded', () => {
          flushTrackerFeedback('complete')
        })
      )
      unsub.add(
        playerEvent.on('error', () => {
          if (activeTrackTracker.isRoam) {
            flushTrackerFeedback('play_error')
          }
        })
      )
      unsub.add(
        onTimeupdate(() => {
          const curId = playerState.playMusicInfo?.musicInfo.id
          if (!playerState.playing || !curId) return
          const time = playerState.progress.nowPlayTime
          const duration = playerState.progress.maxPlayTime
          if (activeTrackTracker.trackId !== curId) {
            resetTrackerForCurrent()
            activeTrackTracker.lastTime = time
            activeTrackTracker.durationSec = duration
            return
          }
          if (duration > 0) activeTrackTracker.durationSec = duration
          const delta = time - activeTrackTracker.lastTime
          if (delta > 0 && delta < 3) {
            activeTrackTracker.listenedSec += delta
          }
          activeTrackTracker.lastTime = time
        })
      )
    })
  })
}
