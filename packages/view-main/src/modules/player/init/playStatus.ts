import { buildMusicName } from '@koda/common/tools'

import { onRelease } from '@/modules/app/shared'
import { settingState } from '@/modules/setting/store/state'
import { completeCrossfadeIfActive } from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { setPlayerPlaying } from '../store/actions'
import { setPlayerTitle } from '../store/commit'
import { playerEvent } from '../store/event'
import { playbackDriver } from '../store/playbackDriver'
import { playerState } from '../store/state'

let unregistered = createUnsubscriptionSet()
export const initPlayStatus = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        playerEvent.on('play', () => {
          playbackDriver.dispatch({ type: 'AUDIO_PLAYING' })
        })
      )
      unregistered.add(
        playerEvent.on('pause', () => {
          playbackDriver.dispatch({ type: 'AUDIO_PAUSED' })
        })
      )
      unregistered.add(
        playerEvent.on('error', () => {
          // Do not dispatch AUDIO_ERROR here: EMIT_PLAYER_ERROR fires this event and
          // playerError handles error refresh / skip-delay counting without double-incrementing.
          setPlayerPlaying(false)
        })
      )
      unregistered.add(
        playerEvent.on('stop', () => {
          if (playbackDriver.getState().phase !== 'stopped') {
            playbackDriver.dispatch({ type: 'USER_STOP' })
          }
          setPlayerTitle(null)
        })
      )
      unregistered.add(
        playerEvent.on('musicChanged', () => {
          setPlayerTitle(
            playerState.musicInfo.id
              ? buildMusicName(
                  settingState.setting['download.fileName'],
                  playerState.musicInfo.name,
                  playerState.musicInfo.singer
                )
              : null
          )
        })
      )
      unregistered.add(
        playerEvent.on('playerPlaying', () => {
          playbackDriver.dispatch({ type: 'AUDIO_PLAYING' })
        })
      )
      unregistered.add(
        playerEvent.on('playerEmptied', () => {
          playbackDriver.dispatch({ type: 'AUDIO_EMPTIED' })
        })
      )
      unregistered.add(
        playerEvent.on('playerEnded', () => {
          completeCrossfadeIfActive()
          playbackDriver.dispatch({ type: 'AUDIO_ENDED' })
        })
      )
    })
  })
}
