import Lyric from '@koda/web/lyric-font-player'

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

export const setVertical = (isVertical: boolean) => {
  lrc?.setVertical(isVertical)
}

export const setMergeExtendedLyrics = (merge: boolean) => {
  lrc?.setMergeExtendedLyrics(merge)
}

export const setShowExtendedLyrics = (show: boolean) => {
  lrc?.setShowExtendedLyrics(show)
}

export const setOptions = (options: { isVertical?: boolean; mergeExtendedLyrics?: boolean; showExtendedLyrics?: boolean }) => {
  lrc?.setOptions(options)
}

export const buildLyricConfig = () => {
  const classicMode = settingState.setting['desktopLyric.mode'] === 'classic'
  return {
    isVertical: !classicMode && settingState.setting['desktopLyric.multiLine.direction'] == 'vertical',
    mergeExtendedLyrics: classicMode,
    showExtendedLyrics: !classicMode || settingState.setting['desktopLyric.classic.showExtendedLyrics'],
  }
}

export const initLyric = () => {
  lrc = new Lyric({
    shadowContent: true,
    activeLineClassName: 'active',
    rate: settingState.setting['player.playbackRate'],
    ...buildLyricConfig(),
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
  })
  return () => {
    lrc?.pause()
    lrc = null
  }
}
