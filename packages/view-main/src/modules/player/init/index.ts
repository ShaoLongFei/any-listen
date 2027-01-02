import { createAudio } from '@/plugins/player'

import { playbackDriver } from '../store/playbackDriver'
import { skipNext } from '../store/playerActions'
import { initMediaDevice } from './mediaDevice'
// import usePlayStatus from './usePlayStatus'
import { initMediaSessionInfo } from './mediaSessionInfo'
import { initPlaybackRate } from './playbackRate'
import { initPlayCmdAction } from './playCmdAction'
import { initPlayerAudioContext } from './playerAudioContext'
import { initPlayerEvent } from './playerEvent'
import { initPlayErrorHandler } from './playErrorHandler'
import { initPlayStatus } from './playStatus'
import { initPreloadNextMusic } from './preloadNextMusic'
import { initProgress } from './progress'
import { initSoundEffect } from './soundEffect'
import { initVolume } from './volume'
import { initWatchList } from './watchList'
import { initRoamPlayerBridge } from '@/modules/roam/index.svelte'

let modulesInitialized = false

export const initPlayer = () => {
  createAudio()
  playbackDriver.setSkipNextHandler((isAuto, isErrorSkip) => skipNext(isAuto, isErrorSkip))
  if (modulesInitialized) return
  modulesInitialized = true

  initPlayerEvent()
  initSoundEffect()
  initMediaDevice() // 初始化音频驱动输出设置
  initPlayerAudioContext()
  initMediaSessionInfo()
  initPlayErrorHandler()
  initPreloadNextMusic()
  initPlayStatus()
  initPlayCmdAction()
  initVolume()
  initPlaybackRate()
  initProgress()
  initWatchList()
  initRoamPlayerBridge()

  // const initPlayStatus1 = usePlayStatus()

  // return () => {
  //   void initPlayStatus1()
  // }
}
