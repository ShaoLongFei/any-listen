import { logs } from '@any-listen/app/modules/logs'
import { onPlayHistoryListAction, onPlayListAction } from '@any-listen/app/modules/player'
import { roamFeedback, roamGetProfile, roamNextBatch, roamStart } from '@any-listen/app/modules/roam'

import { getPlayInfo, playerEvent } from '@/app/modules/player'
import { workers } from '@/app/worker'
import { broadcast } from '@/modules/ipc/websocket'

import type { ExposeClientFunctions, ExposeServerFunctions } from '.'

// 暴露给前端的方法
export const createExposePlayer = () => {
  return {
    async getPlayInfo(event) {
      return getPlayInfo()
    },
    async playerEvent(event, pEvent): Promise<void> {
      switch (pEvent.action) {
        case 'musicChanged':
          playerEvent.musicChanged(pEvent.data.index, pEvent.data.historyIndex, pEvent.data.lastTrackId)
          break
        case 'musicInfoUpdated':
          playerEvent.musicInfoUpdated(pEvent.data)
          break
        case 'progress':
          playerEvent.progress(pEvent.data)
          break
        case 'playbackRate':
          playerEvent.playbackRate(pEvent.data)
          break
        case 'status':
          playerEvent.status(pEvent.data)
          break
        case 'statusText':
          if (pEvent.data) logs.App.logcat.info('[player.status]', pEvent.data)
          playerEvent.statusText(pEvent.data)
          break
        case 'lyricText':
          playerEvent.lyricText(pEvent.data)
          break
        case 'picUpdated':
          playerEvent.picUpdated(pEvent.data)
          break
        case 'lyricUpdated':
          playerEvent.lyricUpdated(pEvent.data)
          break
        case 'lyricOffsetUpdated':
          playerEvent.lyricOffsetUpdated(pEvent.data)
          break
        case 'playInfoUpdated':
          playerEvent.playInfoUpdated(pEvent.data)
          break
        // default:
        //   // eslint-disable-next-line @typescript-eslint/no-unused-vars, no-case-declarations
        //   let neverValue: never = pEvent
      }
      playerEvent.playerEvent(pEvent)
    },
    async playListAction(event, action) {
      return playerEvent.playListAction(action)
    },
    async playHistoryListAction(event, action) {
      return playerEvent.playHistoryListAction(action)
    },
    async recordPlayStat(event, data) {
      await workers.dbService.recordMonthlyPlay(data)
    },
    async getMonthlyReport(event, month) {
      return workers.dbService.getMonthlyReport(month)
    },
    async roamStart(event, req) {
      return roamStart(req)
    },
    async roamNextBatch(event, req) {
      return roamNextBatch(req)
    },
    async roamFeedback(event, req) {
      return roamFeedback(req)
    },
    async roamGetProfile(event) {
      return roamGetProfile()
    },
  } satisfies Partial<ExposeClientFunctions>
}

// 暴露给后端的方法
export const createServerPlayer = () => {
  const actions = {
    async playerAction(action) {
      broadcast((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remoteQueuePlayer.playerAction(action)
      })
    },
    async playListAction(action) {
      broadcast((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remoteQueuePlayer.playListAction(action)
      })
    },
    async playHistoryListAction(action) {
      broadcast((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remoteQueuePlayer.playHistoryListAction(action)
      })
    },
  } satisfies Partial<ExposeServerFunctions>

  // eslint-disable-next-line @typescript-eslint/unbound-method
  onPlayListAction(actions.playListAction)
  // eslint-disable-next-line @typescript-eslint/unbound-method
  onPlayHistoryListAction(actions.playHistoryListAction)

  return actions
}
