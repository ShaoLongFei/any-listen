import { onRelease } from '@/modules/app/shared'
import {
  getErrorCode,
  onCanplay,
  onEmptied,
  onEnded,
  onError,
  onLoadeddata,
  onLoadstart,
  onPause,
  onPlaying,
  onSeeked,
  onWaiting,
} from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

import { markTrace } from '../trace'
import { onPlayerCreated } from '../shared'
import { playerEvent } from '../store/event'

let unregistered = createUnsubscriptionSet()
export const initPlayerEvent = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        onPlaying(() => {
          markTrace('playing')
          playerEvent.playerPlaying()
          playerEvent.play()
        })
      )
      unregistered.add(
        onPause(() => {
          console.log('onPause')
          playerEvent.playerPause()
          playerEvent.pause()
        })
      )
      unregistered.add(
        onEnded(() => {
          markTrace('ended')
          playerEvent.playerEnded()
          // playerEvent.pause()
        })
      )
      unregistered.add(
        onError(() => {
          markTrace('error')
          const errorCode = getErrorCode()
          playerEvent.error(errorCode)
          playerEvent.playerError(errorCode)
        })
      )
      unregistered.add(
        onLoadeddata(() => {
          console.log('onLoadeddata')
          playerEvent.playerLoadeddata()
        })
      )
      unregistered.add(
        onLoadstart(() => {
          markTrace('loadstart')
          playerEvent.playerLoadstart()
        })
      )
      unregistered.add(
        onCanplay(() => {
          markTrace('canplay')
          playerEvent.playerCanplay()
        })
      )
      unregistered.add(
        onEmptied(() => {
          console.log('onEmptied')
          playerEvent.playerEmptied()
          // playerEvent.stop()
        })
      )
      unregistered.add(
        onWaiting(() => {
          markTrace('waiting')
          playerEvent.pause()
          playerEvent.playerWaiting()
        })
      )
      unregistered.add(
        onSeeked(() => {
          playerEvent.playerSeeked()
        })
      )
    })
  })
}
