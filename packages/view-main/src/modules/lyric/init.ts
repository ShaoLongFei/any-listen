import { onRelease } from '@/modules/app/shared'
import { onPlayerCreated } from '@/modules/player/shared'
import { playerEvent } from '@/modules/player/store/event'
import { playerState } from '@/modules/player/store/state'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import { getCurrentTime as getPlayerCurrentTime, onSeeked } from '@/plugins/player'
import { createUnsubscriptionSet } from '@/shared'

// import * as desktopLyric from './desktopLyric'
import * as lyric from './lyric'
import { initMacStatusBarLyric } from './macStatusBarLyric'
import { setOffset } from './store/action'
import { lyricState } from './store/state'
import { initTitleLyric } from './titleLyric'

let playTimer: ReturnType<typeof setTimeout> | null = null

const clearPlayTimer = () => {
  if (playTimer !== null) {
    clearTimeout(playTimer)
    playTimer = null
  }
}

const getCurrentTime = () => {
  return getPlayerCurrentTime() * 1000
}

const play = () => {
  clearPlayTimer()
  // if (!musicInfo.lrc) return
  const currentTime = getCurrentTime()
  lyric.play(currentTime)
}

const schedulePlay = () => {
  clearPlayTimer()
  playTimer = setTimeout(() => {
    playTimer = null
    if (!playerState.playerPlaying) return
    play()
  }, 0)
}

const syncAt = (timeSec?: number) => {
  clearPlayTimer()
  const timeMs = timeSec != null && Number.isFinite(timeSec) ? timeSec * 1000 : getCurrentTime()
  if (playerState.playerPlaying) lyric.play(timeMs)
  else lyric.setTime(timeMs)
}
const pause = () => {
  clearPlayTimer()
  lyric.pause()
}

const stop = () => {
  clearPlayTimer()
  lyric.stop()
}

const setLyricOffset = (offset: number) => {
  lyric.setOffset(offset)
  setOffset(offset)
  playerEvent.lyricOffsetUpdated(offset)
  // console.log('setLyricOffset', offset)
  if (playerState.playerPlaying) schedulePlay()
  else if (playerState.musicInfo.lrc) lyric.setTime(getCurrentTime())
}

const setPlaybackRate = (rate: number) => {
  lyric.setPlaybackRate(rate)

  if (playerState.playerPlaying) schedulePlay()
  else if (playerState.musicInfo.lrc) lyric.setTime(getCurrentTime())
}

const setLyric = (preserveOffset = false) => {
  if (!playerState.musicInfo.id) return
  const prevOffset = lyricState.offset
  if (playerState.musicInfo.lrc) {
    const extendedLyrics = []
    if (settingState.setting['player.isShowLyricRoma'] && playerState.musicInfo.rlrc) {
      extendedLyrics.push(playerState.musicInfo.rlrc)
    }
    if (settingState.setting['player.isShowLyricTranslation'] && playerState.musicInfo.tlrc) {
      extendedLyrics.push(playerState.musicInfo.tlrc)
    }
    if (settingState.setting['player.isSwapLyricTranslationAndRoma']) {
      extendedLyrics.reverse()
    }
    lyric.setLyric(
      settingState.setting['player.isPlayAwlrc'] && playerState.musicInfo.awlrc
        ? playerState.musicInfo.awlrc
        : playerState.musicInfo.lrc,
      extendedLyrics
    )
    if (preserveOffset && lyricState.offset !== prevOffset) {
      lyric.setOffset(prevOffset)
      setOffset(prevOffset)
    }
  }

  if (playerState.playerPlaying) {
    schedulePlay()
  } else if (playerState.musicInfo.lrc) {
    clearPlayTimer()
    lyric.setTime(getCurrentTime())
  }
}
const watchSettings = [
  'player.isShowLyricTranslation',
  'player.isShowLyricRoma',
  'player.isSwapLyricTranslationAndRoma',
  'player.isPlayAwlrc',
] satisfies Array<keyof Koda.AppSetting>

const unregistered = createUnsubscriptionSet()
export const initLyric = () => {
  onRelease(() => {
    stop()
    unregistered.clear()
  })
  settingEvent.on('inited', () => {
    unregistered.register((subscriptions) => {
      subscriptions.add(lyric.initLyric())
      if (import.meta.env.VITE_IS_MAC) subscriptions.add(initMacStatusBarLyric()) // 需在 initTitleLyric 之前初始化
      subscriptions.add(initTitleLyric())
      subscriptions.add(playerEvent.on('lyricUpdated', () => setLyric(false)))
      subscriptions.add(playerEvent.on('setLyricOffset', setLyricOffset))
      subscriptions.add(playerEvent.on('setPlaybackRate', setPlaybackRate))
      subscriptions.add(
        settingEvent.on('updated', (keys) => {
          if (watchSettings.some((k) => keys.includes(k))) setLyric(true)
        })
      )
      subscriptions.add(playerEvent.on('musicChanged', stop))
      subscriptions.add(playerEvent.on('play', play))
      subscriptions.add(playerEvent.on('pause', pause))
      subscriptions.add(playerEvent.on('stop', stop))
      subscriptions.add(playerEvent.on('error', pause))
      subscriptions.add(playerEvent.on('setProgress', (time) => syncAt(time)))
    })
  })
  onPlayerCreated(() => {
    unregistered.add(onSeeked(() => syncAt()))
  })
}
