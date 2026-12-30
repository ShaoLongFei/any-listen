import { onRelease } from '@/modules/app/shared'
import { settingState } from '@/modules/setting/store/state'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'
import { playbackDriver } from '../store/playbackDriver'
import { playerState } from '../store/state'

let unregistered = createUnsubscriptionSet()
export const initPlayErrorHandler = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('playerLoadstart', () => {
          playbackDriver.dispatch({
            type: 'AUDIO_LOADSTART',
            autoSkipOnError: Boolean(settingState.setting['player.autoSkipOnError']),
          })
        })
      )
      unregistered.add(
        playerEvent.on('playerLoadeddata', () => {
          playbackDriver.dispatch({ type: 'AUDIO_LOADEDDATA' })
        })
      )
      unregistered.add(
        playerEvent.on('playerPlaying', () => {
          playbackDriver.dispatch({ type: 'AUDIO_PLAYING' })
        })
      )
      unregistered.add(
        playerEvent.on('playerWaiting', () => {
          playbackDriver.dispatch({ type: 'AUDIO_WAITING' })
        })
      )
      unregistered.add(
        playerEvent.on('playerEmptied', () => {
          playbackDriver.dispatch({ type: 'AUDIO_EMPTIED' })
        })
      )
      unregistered.add(
        playerEvent.on('playerError', (errCode?: number) => {
          playbackDriver.dispatch({
            type: 'AUDIO_ERROR',
            code: errCode,
            autoSkipOnError: Boolean(settingState.setting['player.autoSkipOnError']),
            documentHidden: typeof document !== 'undefined' && document.hidden,
          })
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          playbackDriver.handleTrackChanged(playerState.musicInfo.id ?? null)
        })
      )
    })
  })
}
