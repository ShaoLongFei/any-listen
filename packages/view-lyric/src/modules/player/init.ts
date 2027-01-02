import { onWinMainIPCDisconnected } from '@/modules/app/shared'
import { lyricSnapshotConsumer } from '@/modules/lyric/snapshotSync'
import { settingEvent } from '@/modules/setting/store/event'
import { createUnsubscriptionSet } from '@/shared'
import { getPlayerInfo } from '@/shared/ipcMain'

import { initPlayer as initPlayerModules } from './init/index'
import {
  registerPlayerRemoteEvent,
  sendCreatedEvent,
  sendInitedEvent,
  setLoadErrorPicUrl,
  setMusicInfo,
  setStatePlaybackRate,
  setPlayerPlaying,
  setPlaying,
  setProgress,
  setStatusText,
} from './store/actions'
import { playerEvent } from './store/event'

let initSeq = 0

const init = async (seq: number) => {
  sendCreatedEvent()
  const info = await getPlayerInfo()
  if (seq !== initSeq) return
  setStatusText(info.statusText)
  setLoadErrorPicUrl(info.loadErrorPicUrl)
  // Do not overwrite fresher monotonic snapshot state with legacy getPlayerInfo payload.
  if (lyricSnapshotConsumer.rev === 0) {
    setMusicInfo(info.musicInfo)
    setPlayerPlaying(info.playerPlaying)
    setPlaying(info.playing)
    setProgress(info.progress)
    setStatePlaybackRate(info.playbackRate)
    playerEvent.lyricOffsetUpdated(info.lyricOffset)
  }
  sendInitedEvent()
}

let unregistereds = createUnsubscriptionSet()
export const initPlayer = () => {
  // Register player sub-module listeners once so reconnects do not stack duplicate handlers.
  initPlayerModules()
  onWinMainIPCDisconnected(() => {
    initSeq += 1
    unregistereds.clear()
  })
  settingEvent.on('inited', () => {
    unregistereds.register((subscriptions) => {
      subscriptions.add(registerPlayerRemoteEvent())
    })
    const seq = ++initSeq
    void init(seq)
  })
}
