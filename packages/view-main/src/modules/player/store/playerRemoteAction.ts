import { normalizeCoverUrl } from '@koda/common/coverUrl'
import { checkPicUrl } from '@koda/web'

import { onRelease } from '@/modules/app/shared'
import { appState } from '@/modules/app/store/state'
import { extensionEvent } from '@/modules/extension/store/event'
import { lyricEvent } from '@/modules/lyric/store/event'
import { emitLyricWindowSnapshot } from '@/modules/lyric/windowSnapshot'
import { updateListMusic } from '@/modules/musicLibrary/store/actions'
import { settingState } from '@/modules/setting/store/state'
import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { getMusicPic as getMusicPicFromRemote, getMusicUrl as getMusicUrlFromRemote } from '@/shared/ipc/music'
import { sendPlayerEvent as sendRemotePlayerEvent, sendPlayHistoryListAction } from '@/shared/ipc/player'
import { playerActionEvent, playHistoryListActionEvent } from '@/shared/ipc/player/event'
import { sendPlayerEvent as sendWinLyricPlayerEvent } from '@/shared/ipcLyric'
import { desktopLyricInitedEvent } from '@/shared/ipcLyric/event'
import { entityStore, resolveCanonicalTrackId } from '@/stores/entities.svelte'

import * as commit from './commit'
import { CoverFetchScheduler } from './coverScheduler'
import { playerEvent } from './event'
import {
  dislikeMusic,
  pause,
  play,
  playId,
  seekTo,
  setCollectStatus,
  setLyricOffset,
  setPlaybackRate,
  setVolume,
  setVolumeMute,
  skipNext,
  skipPrev,
  stop,
  togglePlay,
} from './playerActions'
import { inferQueueOriginFromLegacy, isLibraryOrigin, type QueueOrigin } from './queueOrigin'
import { playerState } from './state'

export { getPlayInfo } from '@/shared/ipc/player'
export { getMusicLyric } from '@/shared/ipc/music'

const PIC_CACHE_MAX = 5000
const PIC_CACHE_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Unified `ClientResourceCache` registered in global `cacheRegistry` (auto-cleared on release/extension change).
 */
export const picCache = createClientResourceCache<Koda.IPCMusic.MusicPicInfo>({
  name: 'player:pic',
  maxEntries: PIC_CACHE_MAX,
  ttlMs: PIC_CACHE_TTL_MS,
  clearOnRelease: true,
  clearOnExtChange: true,
})

interface GetMusicPicInfo extends Koda.IPCMusic.GetMusicPicInfo {
  listId?: string | null
  source?: Koda.Player.SourceType | null
  origin?: QueueOrigin | null
}

const buildPicCacheKey = (musicInfo: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): string => {
  return buildCacheKey(['pic', resolveCanonicalTrackId(musicInfo)])
}

const handleGetMusicPicFromRemote = async (info: Koda.IPCMusic.GetMusicPicInfo): Promise<Koda.IPCMusic.MusicPicInfo> => {
  const urlInfo = await getMusicPicFromRemote(info)
  if (urlInfo.isFromCache) {
    const isValid = await checkPicUrl(
      urlInfo.url,
      settingState.setting['network.proxyAllResources'],
      appState.proxyServerHost
    )
    if (!isValid && !info.isRefresh) {
      return handleGetMusicPicFromRemote({ ...info, isRefresh: true })
    }
  }
  return urlInfo
}

const resolvePicOrigin = (info: GetMusicPicInfo): QueueOrigin => {
  if (info.origin) return info.origin
  return inferQueueOriginFromLegacy(info.listId, info.source ?? null)
}

const handleGetMusicPic = async (info: GetMusicPicInfo): Promise<Koda.IPCMusic.MusicPicInfo> => {
  const cacheKey = buildPicCacheKey(info.musicInfo)
  if (info.isRefresh) {
    picCache.delete(cacheKey)
  }

  return picCache.getOrFetch(cacheKey, async () => {
    const urlInfo = await handleGetMusicPicFromRemote(info)
    const normalizedUrl = normalizeCoverUrl(urlInfo.url) ?? urlInfo.url

    // Single canonical entity write: immediately updates all playlists, queue items, and player views!
    const canonicalEntity = entityStore.upsertTrack(info.musicInfo)
    entityStore.updateTrackCover(canonicalEntity, normalizedUrl)

    // Persist cover to library ONLY for real library origins (never roam, download, or online lists).
    const origin = resolvePicOrigin(info)
    if (isLibraryOrigin(origin) && origin.playlistId) {
      void updateListMusic(origin.playlistId, canonicalEntity)
    }

    return {
      ...urlInfo,
      url: normalizedUrl,
    }
  })
}

const getPicFromCache = (musicInfo: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): Koda.IPCMusic.MusicPicInfo | null => {
  return picCache.get(buildPicCacheKey(musicInfo)) ?? null
}

export const clearPicCache = () => {
  picCache.clear()
}

export const getMusicPic = async (info: GetMusicPicInfo): Promise<Koda.IPCMusic.MusicPicInfo> => {
  if (!info.isRefresh) {
    const cache = getPicFromCache(info.musicInfo)
    if (cache && normalizeCoverUrl(cache.url)) return cache

    const entityPic = normalizeCoverUrl(entityStore.getTrack(info.musicInfo)?.meta.picUrl)
    if (entityPic) {
      return { url: entityPic, isFromCache: true }
    }

    const normalizedExisting = normalizeCoverUrl(info.musicInfo.meta.picUrl)
    if (normalizedExisting) {
      return {
        url: normalizedExisting,
        isFromCache: true,
      }
    }
  }
  return handleGetMusicPic(info)
}

/**
 * Single shared coalesced/batched cover fetch scheduler (replaces per-row global listeners + timers).
 */
export const coverFetchScheduler = new CoverFetchScheduler({
  delayMs: 180,
  maxConcurrency: 6,
  getCachedUrl: (trackId, musicInfo) => {
    const cached = getPicFromCache(musicInfo)
    if (cached && normalizeCoverUrl(cached.url)) return cached.url
    const entity = entityStore.getTrack(trackId)
    const entityUrl = normalizeCoverUrl(entity?.meta.picUrl)
    return entityUrl ?? null
  },
  fetchCover: (request) => handleGetMusicPic(request),
})

// Single global subscriptions feeding the shared cover scheduler (O(1) listeners regardless of list length).
entityStore.onTrackUpdated(({ trackId, track }) => {
  coverFetchScheduler.notifyTrackUpdated(trackId, track)
})

extensionEvent.on('resourceListUpdated', (list) => {
  if (!list.resources.musicPic?.length && !list.resources.musicPicSearch?.length) return
  coverFetchScheduler.retryFailed()
})

onRelease(() => {
  coverFetchScheduler.clear()
})

export const getMusicPicDelay = (info: GetMusicPicInfo, onUrl: (url: string) => void): (() => void) => {
  return coverFetchScheduler.request(info, onUrl)
}

const getOtherSourcePromises = new Map<string, Promise<Koda.IPCMusic.MusicUrlInfo>>()
const prevProgress = {
  duration: -1,
  currentTime: -1,
}

const resetPrevProgress = () => {
  prevProgress.duration = -1
  prevProgress.currentTime = -1
}

export const getMusicUrl = async (info: Koda.IPCMusic.GetMusicUrlInfo): Promise<Koda.IPCMusic.MusicUrlInfo> => {
  const key = `${info.musicInfo.id}_${info.quality}_${info.isRefresh}`

  if (getOtherSourcePromises.has(key)) return getOtherSourcePromises.get(key)!

  const promise = new Promise<Koda.IPCMusic.MusicUrlInfo>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timeout = null
      reject(new Error('find music timeout'))
    }, 12_000)
    getMusicUrlFromRemote(info)
      .then(resolve)
      .catch(reject)
      .finally(() => {
        if (timeout) clearTimeout(timeout)
      })
  }).finally(() => {
    if (getOtherSourcePromises.has(key)) getOtherSourcePromises.delete(key)
  })
  getOtherSourcePromises.set(key, promise)
  return promise
}

/**
 * 覆盖历史播放列表
 * @param data
 */
export const setPlayHistoryList = async (data: Koda.IPCPlayer.PlayHistoryListActionSet) => {
  commit.setPlayHistoryList(data)
  await sendPlayHistoryListAction({ action: 'setList', data })
}

/**
 * 添加历史播放列表
 * @param data
 */
export const addPlayHistoryList = async (data: Koda.IPCPlayer.PlayHistoryListActionAdd) => {
  await sendPlayHistoryListAction({ action: 'addList', data })
}

/**
 * 移除历史播放列表
 * @param data
 */
export const removePlayHistoryList = async (data: Koda.IPCPlayer.PlayHistoryListActionRemove) => {
  await sendPlayHistoryListAction({ action: 'removeIdx', data })
}

const sendPlayerEvent = async (event: Koda.IPCPlayer.PlayerEvent) => {
  await sendRemotePlayerEvent(event)
  void sendWinLyricPlayerEvent(event)
}

const unregistereds = new Set<() => void>()
export const registerLocalPlayerAction = () => {
  let preStatus: Koda.IPCPlayer.PlayerStatus = 'stopped'

  const handleStatusChange = (status: Koda.IPCPlayer.PlayerStatus) => {
    preStatus = status
    void sendPlayerEvent({ action: 'status', data: [status, playerState.playing] })
    emitLyricWindowSnapshot(status)
  }

  unregistereds.add(playerEvent.on('playerPlaying', () => handleStatusChange('playing')))
  unregistereds.add(playerEvent.on('playerPause', () => handleStatusChange('paused')))
  unregistereds.add(
    playerEvent.on('playerStop', () => {
      resetPrevProgress()
      handleStatusChange('stopped')
    })
  )
  unregistereds.add(playerEvent.on('playerLoadstart', () => handleStatusChange('loading')))
  unregistereds.add(playerEvent.on('playerWaiting', () => handleStatusChange('buffering')))
  unregistereds.add(playerEvent.on('playerEnded', () => handleStatusChange('ended')))
  unregistereds.add(playerEvent.on('playerEmptied', () => handleStatusChange('paused')))
  unregistereds.add(playerEvent.on('playerError', () => handleStatusChange('error')))
  unregistereds.add(
    playerEvent.on('stop', () => {
      resetPrevProgress()
      handleStatusChange('stopped')
    })
  )
  unregistereds.add(
    playerEvent.on('playStatusChanged', (state) => {
      void sendPlayerEvent({ action: 'status', data: [preStatus, state] })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('statusTextChanged', (text) => {
      void sendPlayerEvent({ action: 'statusText', data: text })
    })
  )
  if (import.meta.env.VITE_IS_DESKTOP) {
    unregistereds.add(
      lyricEvent.on('lineChanged', (text) => {
        void sendPlayerEvent({ action: 'lyricText', data: text })
      })
    )
  }
  unregistereds.add(
    playerEvent.on('progressChanged', (progress) => {
      let requiredUpdate = false
      if (prevProgress.duration !== progress.maxPlayTime) {
        requiredUpdate = true
        prevProgress.duration = progress.maxPlayTime
      }
      const curTime = Math.round(progress.nowPlayTime)
      if (prevProgress.currentTime !== curTime) {
        requiredUpdate = true
        prevProgress.currentTime = curTime
      }
      if (requiredUpdate) {
        void sendPlayerEvent({ action: 'progress', data: progress })
      }
    })
  )
  unregistereds.add(
    playerEvent.on('setProgress', (time) => {
      resetPrevProgress()
      emitLyricWindowSnapshot(undefined, time)
    })
  )
  unregistereds.add(
    playerEvent.on('playerSeeked', () => {
      resetPrevProgress()
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('musicChanged', (index, historyIndex, lastTrackId) => {
      resetPrevProgress()
      void sendPlayerEvent({ action: 'musicChanged', data: { index, historyIndex, lastTrackId } })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('musicInfoChanged', (info) => {
      void sendPlayerEvent({ action: 'musicInfoUpdated', data: info })
      if (
        info.id !== undefined ||
        info.name !== undefined ||
        info.singer !== undefined ||
        info.album !== undefined ||
        info.pic !== undefined ||
        info.lrc !== undefined
      ) {
        emitLyricWindowSnapshot()
      }
    })
  )
  unregistereds.add(
    playerEvent.on('playInfoChanged', (info) => {
      void sendPlayerEvent({ action: 'playInfoUpdated', data: info })
    })
  )
  unregistereds.add(
    playerEvent.on('picUpdated', (pic) => {
      void sendPlayerEvent({ action: 'picUpdated', data: pic })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('lyricUpdated', (lyric) => {
      void sendPlayerEvent({ action: 'lyricUpdated', data: lyric })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('lyricOffsetUpdated', (offset) => {
      void sendPlayerEvent({ action: 'lyricOffsetUpdated', data: offset })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    playerEvent.on('playbackRateUpdated', (rate) => {
      void sendPlayerEvent({ action: 'playbackRate', data: rate })
      emitLyricWindowSnapshot()
    })
  )
  unregistereds.add(
    desktopLyricInitedEvent.on(() => {
      emitLyricWindowSnapshot()
    })
  )

  return () => {
    if (unregistereds.size) {
      for (const fn of unregistereds.values()) fn()
      unregistereds.clear()
    }
  }
}

export const registerRemotePlayerAction = () => {
  return playerActionEvent.on((action): void => {
    switch (action.action) {
      case 'seek':
        seekTo(action.data)
        break
      case 'skip':
        playId(action.data)
        break
      case 'play':
        play()
        break
      case 'pause':
        pause()
        break
      case 'stop':
        stop()
        break
      case 'toggle':
        togglePlay()
        break
      case 'next':
        void skipNext()
        break
      case 'prev':
        void skipPrev()
        break
      case 'collectStatus':
        setCollectStatus(action.data)
        break
      case 'lyricOffset':
        setLyricOffset(action.data)
        break
      case 'playbackRate':
        setPlaybackRate(action.data)
        break
      case 'volume':
        setVolume(action.data)
        break
      case 'volumeMute':
        setVolumeMute(action.data)
        break
      case 'dislike':
        void dislikeMusic()
        break
    }
  })
}

export const registerRemoteHistoryListAction = () => {
  return playHistoryListActionEvent.on((action): void => {
    switch (action.action) {
      case 'setList':
        commit.setPlayHistoryList(action.data)
        break
      case 'addList':
        commit.addPlayHistoryList(action.data)
        break
      case 'removeIdx':
        commit.removePlayHistoryList(action.data)
        break
    }
  })
}
