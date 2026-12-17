import { throttle } from '@any-listen/common/utils'

import { getCurrentAccountScope, runInAccountScope } from '../../common/accountScope'
import { workers } from '../worker'
import { getPlayTime, savePlayTime } from './playTimeStore'

const playInfos = new Map<string, AnyListen.Player.SavedPlayInfo>()
const initPromises = new Map<string, Promise<void>>()
const savePlayInfoThrottles = new Map<string, () => void>()
const savePlayTimeThrottles = new Map<string, () => void>()

const initPlayInfo = async (scope: string): Promise<AnyListen.Player.SavedPlayInfo> => {
  const cached = playInfos.get(scope)
  if (cached !== undefined) return cached
  let promise = initPromises.get(scope)
  if (!promise) {
    promise = runInAccountScope(scope, async () => {
      const [info, time] = await Promise.all([workers.dbService.queryMetadataPlayInfo(), getPlayTime()])
      if (info.index > -1) info.time = time
      playInfos.set(scope, info)
    }).finally(() => {
      initPromises.delete(scope)
    })
    initPromises.set(scope, promise)
  }
  await promise
  return playInfos.get(scope)!
}

const triggerSavePlayInfo = (scope: string) => {
  let throttled = savePlayInfoThrottles.get(scope)
  if (!throttled) {
    throttled = throttle(() => {
      const info = playInfos.get(scope)
      if (!info) return
      void runInAccountScope(scope, () => workers.dbService.saveMetadataPlayInfo(info))
    }, 500)
    savePlayInfoThrottles.set(scope, throttled)
  }
  throttled()
}

const triggerSavePlayTime = (scope: string) => {
  let throttled = savePlayTimeThrottles.get(scope)
  if (!throttled) {
    throttled = throttle(() => {
      const info = playInfos.get(scope)
      if (!info) return
      void runInAccountScope(scope, () => savePlayTime(info.time))
    }, 500)
    savePlayTimeThrottles.set(scope, throttled)
  }
  throttled()
}

export const setPlayTime = async (time: number) => {
  const scope = getCurrentAccountScope()
  const playInfo = await initPlayInfo(scope)
  if (playInfo.time === time) return
  playInfo.time = time
  triggerSavePlayTime(scope)
}

export const setPlayMusic = async (index: number, historyIndex: number, lastTrackId?: string | null) => {
  const scope = getCurrentAccountScope()
  const playInfo = await initPlayInfo(scope)
  if (lastTrackId === undefined) lastTrackId = playInfo.lastTrackId
  if (playInfo.index === index && playInfo.historyIndex === historyIndex) return
  playInfos.set(scope, {
    index,
    time: 0,
    maxTime: 0,
    historyIndex,
    lastTrackId,
    isLinkedList: playInfo.isLinkedList,
  })
  triggerSavePlayInfo(scope)
  triggerSavePlayTime(scope)
}

export const setPlayInfo = async (duration?: number, index?: number, lastTrackId?: string | null, isLinkedList?: boolean) => {
  const scope = getCurrentAccountScope()
  const playInfo = await initPlayInfo(scope)
  let updated = false
  if (duration != null) {
    duration = Math.round(duration)
    if (playInfo.maxTime !== duration) {
      playInfo.maxTime = duration
      updated ||= true
    }
  }
  if (index != null && playInfo.index !== index) {
    playInfo.index = index
    updated ||= true
  }
  if (lastTrackId !== undefined && playInfo.lastTrackId !== lastTrackId) {
    playInfo.lastTrackId = lastTrackId
    updated ||= true
  }
  if (isLinkedList !== undefined && playInfo.isLinkedList !== isLinkedList) {
    playInfo.isLinkedList = isLinkedList
    updated ||= true
  }
  if (!updated) return
  triggerSavePlayInfo(scope)
}

export const getPlayInfo = async () => {
  const scope = getCurrentAccountScope()
  return initPlayInfo(scope)
}
