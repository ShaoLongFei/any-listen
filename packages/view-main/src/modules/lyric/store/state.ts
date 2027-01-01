export interface Line {
  text: string
  time: number
  extendedLyrics: string[]
}

export interface InitState {
  lines: Line[]
  text: string
  line: number
  offset: number // 歌词延迟
}

export const lyricState: InitState = {
  lines: [],
  text: '',
  line: 0,
  offset: 0, // 歌词延迟
}
