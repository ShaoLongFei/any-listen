import { roamFeedback, roamGetProfile, roamNextBatch, roamStart } from '@any-listen/app/modules/roam'

import type { HostAdapter } from '../adapter'
import type { SharedHostModules } from '../modules'

export function createExposePlayer<TSession>(
  host: HostAdapter<TSession>,
  services: Pick<SharedHostModules, 'player'>
) {
  const { playerEvent } = services.player

  return {
    async getPlayInfo(_session: TSession) {
      return services.player.getPlayInfo()
    },
    async playerEvent(_session: TSession, pEvent: AnyListen.IPCPlayer.PlayerEvent): Promise<void> {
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
          if (pEvent.data) host.logger.info('[player.status]', pEvent.data)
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
      }
      playerEvent.playerEvent(pEvent)
    },
    async playListAction(_session: TSession, action: AnyListen.IPCPlayer.PlayListAction) {
      return playerEvent.playListAction(action)
    },
    async playHistoryListAction(_session: TSession, action: AnyListen.IPCPlayer.PlayHistoryListAction) {
      return playerEvent.playHistoryListAction(action)
    },
    async recordPlayStat(
      _session: TSession,
      data: { musicInfo: AnyListen.Music.MusicInfo; seconds: number; month?: string }
    ) {
      await host.workers.dbService.recordMonthlyPlay(data)
    },
    async getMonthlyReport(_session: TSession, month?: string) {
      return host.workers.dbService.getMonthlyReport(month)
    },
    async roamStart(_session: TSession, req?: AnyListen.IPCPlayer.RoamStartRequest) {
      return roamStart(req)
    },
    async roamNextBatch(_session: TSession, req: AnyListen.IPCPlayer.RoamNextBatchRequest) {
      return roamNextBatch(req)
    },
    async roamFeedback(_session: TSession, req: AnyListen.IPCPlayer.RoamFeedbackRequest) {
      return roamFeedback(req)
    },
    async roamGetProfile(_session: TSession) {
      return roamGetProfile()
    },
  }
}
