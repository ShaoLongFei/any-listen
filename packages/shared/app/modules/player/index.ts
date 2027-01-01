import type { DBServiceTypes } from '../worker/utils'
import { initPlayerEvent, playerEvent } from './event'

export const initPlayer = (_dbService: DBServiceTypes, _dataPath?: string) => {
  initPlayerEvent(_dbService)
}

export const onPlayListAction = (listAction: (action: Koda.IPCPlayer.PlayListAction) => Promise<void>): (() => void) => {
  playerEvent.on('playListAction', listAction)
  return () => {
    playerEvent.off('playListAction', listAction)
  }
}

export const onPlayHistoryListAction = (
  listAction: (action: Koda.IPCPlayer.PlayHistoryListAction) => Promise<void>
): (() => void) => {
  playerEvent.on('playHistoryListAction', listAction)
  return () => {
    playerEvent.off('playHistoryListAction', listAction)
  }
}

export { playerEvent }

export { getPlayInfo, setPlayInfo, setPlayMusic, setPlayTime } from './playInfo'
export { getPlayMusicInfo, setPlayMusicInfo } from './state'
