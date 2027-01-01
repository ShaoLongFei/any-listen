import Lyric from '@koda/web/lyric-font-player'

import { clearTimeoutBg, setTimeoutBg } from '@/shared/tools'

import { settingState } from '../setting/store/state'
import { setLines, setOffset as setStoreOffset, setText } from './store/action'
import type { Line } from './store/state'

interface RawLyricLine {
  text: string
  time: number
  extendedLyrics: string[]
  dom_line: HTMLDivElement
}

let lrc: Lyric | null = null

// Keep DOM element references outside global lyric store state via a WeakMap keyed by pure `Line` records.
const lineElementMap = new WeakMap<Line, HTMLDivElement>()

const detachDomLines = (rawLines: RawLyricLine[]): Line[] => {
  return rawLines.map((raw) => {
    const pureLine: Line = {
      text: raw.text,
      time: raw.time,
      extendedLyrics: [...raw.extendedLyrics],
    }
    lineElementMap.set(pureLine, raw.dom_line)
    return pureLine
  })
}

export const getLineElement = (line: Line): HTMLDivElement | null => {
  return lineElementMap.get(line) ?? null
}

export const setOffset = (offset: number) => {
  lrc?.setOffset(offset)
}

export const setPlaybackRate = (rate: number) => {
  lrc?.setPlaybackRate(rate)
}

export const setLyric = (lrcStr: string, extLrc: string[]) => {
  lrc?.setLyric(lrcStr, extLrc)
}

const sources = new Set<string>()
let prevDisabled = false
let tempDisabled = false
export const setDisabledAutoPause = (disabled: boolean, source?: 'statusBarLyric' | 'titleLyric' | 'mediaSessionLyric') => {
  let currentDisabled = prevDisabled
  if (source) {
    sources[disabled ? 'add' : 'delete'](source)
    if (tempDisabled) currentDisabled = sources.size > 0
  } else {
    tempDisabled = disabled
    if (!sources.size) return
    currentDisabled = disabled
  }
  if (prevDisabled == currentDisabled) return
  prevDisabled = currentDisabled
  if (!currentDisabled) {
    lrc?.setTimeoutTools()
    return
  }
  lrc?.setTimeoutTools({
    setTimeout: setTimeoutBg,
    clearTimeout: clearTimeoutBg,
    nextTick: (handler: () => void) => {
      return setTimeoutBg(handler, 60)
    },
    cancelNextTick: clearTimeoutBg,
  })
}

export const getDisabledAutoPause = () => {
  return sources.size > 0
}

export const getDisabledAutoPauseSize = () => {
  return sources.size
}

export const play = (currentTime: number) => {
  lrc?.play(currentTime)
}

export const setTime = (currentTime: number) => {
  lrc?.setTime(currentTime)
}

export const pause = () => {
  lrc?.pause()
}

export const stop = () => {
  lrc?.setLyric('')
  setText('', -1)
}

export const initLyric = () => {
  lrc = new Lyric({
    shadowContent: false,
    onPlay(line: number, text: string) {
      setText(text, line)
    },
    onSetLyric(lines: RawLyricLine[], offset: number) {
      setLines(detachDomLines(lines))
      setText('', -1)
      setStoreOffset(offset)
    },
    onUpdateLyric(lines: RawLyricLine[]) {
      setLines(detachDomLines(lines))
      setText('', -1)
    },
    rate: settingState.setting['player.playbackRate'],
  })
  return () => {
    lrc?.pause()
    lrc = null
  }
}
