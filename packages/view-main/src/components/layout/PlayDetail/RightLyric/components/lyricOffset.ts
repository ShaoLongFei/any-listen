const OFFSET_TAG_RXP = /(?:^|\r?\n)[ \t]*\[offset:[ \t]*([+-]?\d+)[ \t]*\]/i
const OFFSET_TAG_ALL_RXP = /(^|\r?\n)[ \t]*\[offset:[ \t]*([+-]?\d+)[ \t]*\]/gi

export const parseLyricOffsetTag = (lrc: string | null | undefined): number => {
  if (!lrc) return 0
  const match = OFFSET_TAG_RXP.exec(lrc)
  if (!match) return 0
  const val = Number.parseInt(match[1], 10)
  return Number.isNaN(val) ? 0 : val
}

export const applyLyricOffsetTag = (text: string | null | undefined, newOffset: number): string | null => {
  if (text == null) return null
  if (!text) return text
  if (OFFSET_TAG_RXP.test(text)) {
    return text.replace(OFFSET_TAG_ALL_RXP, `$1[offset:${newOffset}]`)
  }
  return `[offset:${newOffset}]\n${text}`
}

export interface LyricOffsetPayload {
  lyric: string
  tlyric: string | null
  rlyric: string | null
  awlyric: string | null
}

export const applyOffsetToLyricBundle = (
  bundle: LyricOffsetPayload,
  newOffset: number
): LyricOffsetPayload => ({
  lyric: applyLyricOffsetTag(bundle.lyric, newOffset) ?? bundle.lyric,
  tlyric: applyLyricOffsetTag(bundle.tlyric, newOffset),
  rlyric: applyLyricOffsetTag(bundle.rlyric, newOffset),
  awlyric: applyLyricOffsetTag(bundle.awlyric, newOffset),
})
