import { sharedHostModules } from '@/sharedHostModules'

export const { initPlayer, getPlayInfo, getPlayerMusic, checkCollect, collectMusic, uncollectMusic, playerEvent } =
  sharedHostModules.player

export * as playerActions from './actions'
