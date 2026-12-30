import { onRelease } from '@/modules/app/shared'
import { commandEvent } from '@/modules/command/event'
import { i18n } from '@/plugins/i18n'
import { createUnsubscriptionSet } from '@/shared'

import { onPlayerCreated } from '../shared'
import { collectMusic, dislikeMusic, pause, play, setStatusText, skipNext, skipPrev, togglePlay, uncollectMusic } from '../store/actions'
import { playerState } from '../store/state'
import { isCurrentTrace } from '../trace'

let unregistered = createUnsubscriptionSet()
export const initPlayCmdAction = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onPlayerCreated(() => {
    unregistered.register((unregistered) => {
      unregistered.add(
        commandEvent.register('play', async () => {
          play()
        })
      )
      unregistered.add(
        commandEvent.register('pause', async () => {
          pause()
        })
      )
      unregistered.add(
        commandEvent.register('playToggle', async () => {
          togglePlay()
        })
      )
      unregistered.add(
        commandEvent.register('next', async () => {
          void skipNext()
        })
      )
      unregistered.add(
        commandEvent.register('previous', async () => {
          void skipPrev()
        })
      )
      unregistered.add(
        commandEvent.register('favorite', async () => {
          void collectMusic()
        })
      )
      unregistered.add(
        commandEvent.register('unfavorite', async () => {
          uncollectMusic()
        })
      )
      unregistered.add(
        commandEvent.register('dislike', async () => {
          void dislikeMusic()
        })
      )
      unregistered.add(
        commandEvent.register('audioResolveStage', async (traceId?: string, stage?: string) => {
          if (!traceId || !isCurrentTrace(traceId) || !playerState.playing || playerState.playerPlaying) return
          if (stage === 'primary') {
            setStatusText(i18n.t('player__resolving_primary'))
          } else if (stage === 'alternatives') {
            setStatusText(i18n.t('player__resolving_alternatives'))
          }
        })
      )
    })
  })
}
