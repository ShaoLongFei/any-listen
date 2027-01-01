import { createPlayMusicInfoList } from '@koda/common/tools'

import { onRelease } from '@/modules/app/shared'
import { listeningSessionTracker } from '@/modules/player/listeningSessionTracker'
import { onPlayerCreated } from '@/modules/player/shared'
import {
  addPlayListMusic,
  collectMusic,
  dislikeMusic,
  playQueueWithOrigin,
  removePlayListMusic,
  skipNext,
  togglePlay,
  uncollectMusic,
} from '@/modules/player/store/actions'
import { playerEvent } from '@/modules/player/store/event'
import {
  isRoamOrigin,
  ROAM_LIST_ID_PREFIX,
  toLegacyListIdAndSource,
  type RoamQueueOrigin,
} from '@/modules/player/store/queueOrigin'
import { countRemainingInShuffleOrder } from '@/modules/player/store/shuffleOrder'
import { playerState } from '@/modules/player/store/state'
import { planSuccessors } from '@/modules/player/store/successors'
import { settingState } from '@/modules/setting/store/state'
import { createUnsubscriptionSet } from '@/shared'
import { roamFeedback, roamGetProfile, roamNextBatch, roamStart } from '@/shared/ipc/player'

const REPLENISH_THRESHOLD = 4
const BATCH_SIZE = 14

export const isRoamListId = (listId: string | null | undefined): listId is string => {
  return Boolean(listId && listId.startsWith(ROAM_LIST_ID_PREFIX))
}

export const isActiveRoamQueue = (): boolean => {
  return isRoamOrigin(playerState.queueOrigin)
}

export const roamState = $state({
  sessionId: '',
  mode: 'default' as Koda.IPCPlayer.RoamMode,
  loading: false,
  replenishing: false,
  error: '',
  seedSummary: '',
  degraded: false,
  pivotedNotice: '',
  profile: null as Koda.IPCPlayer.RoamProfileSummary | null,
  selectedColdTags: [] as string[],
  reasonByTrackId: {} as Record<string, Koda.IPCPlayer.RoamTrackReason>,
})

let pivotNoticeTimer: ReturnType<typeof setTimeout> | null = null

const flashPivotNotice = (text: string) => {
  roamState.pivotedNotice = text
  if (pivotNoticeTimer) clearTimeout(pivotNoticeTimer)
  pivotNoticeTimer = setTimeout(() => {
    roamState.pivotedNotice = ''
    pivotNoticeTimer = null
  }, 4200)
}

const registerTrackReasons = (items: Koda.IPCPlayer.RoamTrackItem[]) => {
  const next = { ...roamState.reasonByTrackId }
  for (const item of items) {
    next[item.musicInfo.id] = item.reason
  }
  const keys = Object.keys(next)
  if (keys.length > 240) {
    for (const oldKey of keys.slice(0, keys.length - 180)) {
      delete next[oldKey]
    }
  }
  roamState.reasonByTrackId = next
}

export const getTrackRoamReason = (musicId: string | null | undefined): Koda.IPCPlayer.RoamTrackReason | null => {
  if (!musicId) return null
  return roamState.reasonByTrackId[musicId] ?? null
}

export const loadRoamProfile = async (): Promise<Koda.IPCPlayer.RoamProfileSummary | null> => {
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
  mode?: Koda.IPCPlayer.RoamMode
  seedTrack?: Koda.Music.MusicInfo | null
  coldStartTags?: string[]
}): Promise<boolean> => {
  if (roamState.loading) return false
  const targetMode: Koda.IPCPlayer.RoamMode = options?.seedTrack ? 'seed' : options?.mode ?? roamState.mode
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

    // Suppress previous session's skip_early feedback before switching sessions.
    listeningSessionTracker.markFeedbackReported()

    roamState.sessionId = res.sessionId
    roamState.mode = res.mode
    roamState.seedSummary = res.seedSummary
    roamState.degraded = Boolean(res.degraded)
    registerTrackReasons(res.tracks)

    const roamOrigin: RoamQueueOrigin = {
      kind: 'roam',
      sessionId: res.sessionId,
      mode: res.mode,
    }
    const musicInfos = res.tracks.map((t) => t.musicInfo)
    await playQueueWithOrigin(roamOrigin, musicInfos, 0, true)
    void loadRoamProfile()
    return true
  } catch (err) {
    roamState.error = err instanceof Error ? err.message : '漫游启动失败，请稍后重试'
    return false
  } finally {
    roamState.loading = false
  }
}

export const switchRoamMode = async (mode: Exclude<Koda.IPCPlayer.RoamMode, 'seed'>) => {
  const prevMode = roamState.mode
  roamState.mode = mode
  if (isActiveRoamQueue()) {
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
  if (isActiveRoamQueue() && playerState.playMusicInfo) {
    togglePlay()
    return
  }
  await startRoam({ mode: roamState.mode })
}

export const roamNext = async () => {
  if (!isActiveRoamQueue()) {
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
  const snap = listeningSessionTracker.getSnapshot()
  void roamFeedback({
    sessionId: roamState.sessionId || undefined,
    musicInfo: cur,
    event: 'like',
    listenedSeconds: Math.round(snap.accumulatedSec),
    durationSeconds: Math.round(snap.durationSec || playerState.progress.maxPlayTime),
    tags: reason?.tags,
  }).catch(() => {})
}

export const roamDislikeCurrent = async () => {
  const cur = playerState.playMusicInfo?.musicInfo
  if (!cur) return
  listeningSessionTracker.markFeedbackReported(cur.id)
  const reason = getTrackRoamReason(cur.id)
  const snap = listeningSessionTracker.getSnapshot()
  const fbPromise = roamFeedback({
    sessionId: roamState.sessionId || undefined,
    musicInfo: cur,
    event: 'dislike',
    listenedSeconds: Math.round(snap.accumulatedSec),
    durationSeconds: Math.round(snap.durationSec || playerState.progress.maxPlayTime),
    tags: reason?.tags,
  }).catch(() => null)

  await dislikeMusic()
  const fb = await fbPromise
  if (fb?.shouldRefreshUpcoming && isActiveRoamQueue()) {
    void refreshUpcomingAfterPivot()
  }
}

export const getUpcomingRoamTracks = (
  _playList: Koda.Player.PlayMusicInfo[],
  _playMusicInfo: Koda.Player.PlayMusicInfo | null,
  _dislikeIds: Set<string>,
  limit = 3
): Koda.Music.MusicInfo[] => {
  const mode = settingState.setting['player.togglePlayMethod']
  const planned = planSuccessors(playerState, mode, limit)
  if (planned.length) {
    return planned.map((s) => s.info.musicInfo)
  }
  const eligible = playerState.items.filter((m) => !playerState.dislikeIds.has(m.itemId))
  if (!eligible.length) return []
  const curId = playerState.currentItemId
  const curIdx = curId ? eligible.findIndex((m) => m.itemId === curId) : -1
  if (curIdx < 0) return eligible.slice(0, limit).map((m) => m.musicInfo)
  return eligible.slice(curIdx + 1, curIdx + 1 + limit).map((m) => m.musicInfo)
}

const countRemainingTracks = (): number => {
  const mainItems = playerState.items.filter((m) => !playerState.dislikeIds.has(m.itemId))
  const curItemId = playerState.currentItemId
  if (settingState.setting['player.togglePlayMethod'] === 'random') {
    return countRemainingInShuffleOrder(playerState.shuffleOrder, playerState.items, curItemId, playerState.dislikeIds)
  }
  const curIdx = curItemId ? mainItems.findIndex((m) => m.itemId === curItemId) : -1
  if (curIdx < 0) return mainItems.length
  return Math.max(0, mainItems.length - 1 - curIdx)
}

const maybeReplenishQueue = async () => {
  const activeOrigin = playerState.queueOrigin
  if (!isRoamOrigin(activeOrigin)) return
  if (!roamState.sessionId || roamState.replenishing || roamState.loading) return
  if (countRemainingTracks() > REPLENISH_THRESHOLD) return

  const expectedSessionId = activeOrigin.sessionId
  const legacy = toLegacyListIdAndSource(activeOrigin)

  roamState.replenishing = true
  try {
    const res = await roamNextBatch({
      sessionId: roamState.sessionId,
      batchSize: BATCH_SIZE,
    })
    if (!isRoamOrigin(playerState.queueOrigin) || playerState.queueOrigin.sessionId !== expectedSessionId) return
    if (!res.tracks.length) return

    registerTrackReasons(res.tracks)
    const existingIds = new Set(playerState.items.map((m) => m.musicInfo.id))
    const freshMusicInfos = res.tracks.map((t) => t.musicInfo).filter((m) => !existingIds.has(m.id))
    if (!freshMusicInfos.length) return

    const toAppend = createPlayMusicInfoList({
      musicInfos: freshMusicInfos,
      listId: legacy.listId ?? '',
      source: legacy.source,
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
  const activeOrigin = playerState.queueOrigin
  if (!isRoamOrigin(activeOrigin) || !roamState.sessionId || roamState.replenishing) return
  const expectedSessionId = activeOrigin.sessionId
  const legacy = toLegacyListIdAndSource(activeOrigin)

  roamState.replenishing = true
  try {
    const res = await roamNextBatch({
      sessionId: roamState.sessionId,
      batchSize: BATCH_SIZE,
    })
    if (
      !isRoamOrigin(playerState.queueOrigin) ||
      playerState.queueOrigin.sessionId !== expectedSessionId ||
      !res.tracks.length
    ) {
      return
    }

    registerTrackReasons(res.tracks)
    const curItemId = playerState.currentItemId
    const curIdx = curItemId ? playerState.items.findIndex((m) => m.itemId === curItemId) : -1
    const staleItemIds = curIdx >= 0 ? playerState.items.slice(curIdx + 1).map((m) => m.itemId) : []

    if (staleItemIds.length) {
      await removePlayListMusic(staleItemIds)
    }

    const existingIds = new Set(playerState.items.map((m) => m.musicInfo.id))
    const freshMusicInfos = res.tracks.map((t) => t.musicInfo).filter((m) => !existingIds.has(m.id))
    if (freshMusicInfos.length) {
      const toAppend = createPlayMusicInfoList({
        musicInfos: freshMusicInfos,
        listId: legacy.listId ?? '',
        source: legacy.source,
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
        listeningSessionTracker.onRoamFeedback((payload) => {
          const reason = getTrackRoamReason(payload.musicInfo.id)
          void roamFeedback({
            sessionId: payload.isRoam ? payload.roamSessionId || roamState.sessionId || undefined : undefined,
            musicInfo: payload.musicInfo,
            event: payload.event,
            listenedSeconds: payload.listenedSeconds,
            durationSeconds: payload.durationSeconds,
            tags: reason?.tags,
          })
            .then((res) => {
              if (payload.isRoam && res?.shouldRefreshUpcoming && isActiveRoamQueue()) {
                void refreshUpcomingAfterPivot()
              }
            })
            .catch(() => {})
        })
      )
      unsub.add(
        playerEvent.on('musicChanged', () => {
          void maybeReplenishQueue()
        })
      )
    })
  })
}
