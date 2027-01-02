import { getNow, TimeoutTools } from './utils.js'

const timeFieldExp = /^(?:\[[\d:.]+\])+/g
const timeExp = /\d{1,3}(?::\d{1,3}){1,2}(?:\.\d{1,3})?/g
const tagRegMap = {
  title: 'ti',
  artist: 'ar',
  album: 'al',
  offset: 'offset',
  by: 'by',
}
const awlrcTimeRxp = /<\d+,\d+>/g

const root = typeof window !== 'undefined' ? window : globalThis

const parseTimeToMs = (timeStr) => {
  const clean = timeStr.trim()
  const parts = clean.split(':')
  if (parts.length > 3 || parts.length < 2) return null
  while (parts.length < 3) parts.unshift('0')
  const [hStr, mStr, secPart] = parts
  const [sStr, fracRaw = ''] = secPart.split('.')
  const h = parseInt(hStr, 10)
  const m = parseInt(mStr, 10)
  const s = parseInt(sStr, 10)
  if (Number.isNaN(h) || Number.isNaN(m) || Number.isNaN(s)) return null
  let ms = 0
  if (fracRaw.length === 1) ms = parseInt(fracRaw, 10) * 100
  else if (fracRaw.length === 2) ms = parseInt(fracRaw, 10) * 10
  else if (fracRaw.length >= 3) ms = parseInt(fracRaw.slice(0, 3), 10)
  if (Number.isNaN(ms)) ms = 0
  return h * 3600000 + m * 60000 + s * 1000 + ms
}

const parseExtendedLyric = (sortedLines, linesByMs, extendedLyric) => {
  const extendedLines = extendedLyric.split(/\r\n|\n|\r/)
  for (let i = 0; i < extendedLines.length; i++) {
    const line = extendedLines[i].trim()
    timeFieldExp.lastIndex = 0
    let result = timeFieldExp.exec(line)
    if (result) {
      const timeField = result[0]
      const text = line.replace(timeFieldExp, '').trim()
      // https://github.com/lyswhut/lx-music-desktop/issues/1499
      if (text && text != '//') {
        const times = timeField.match(timeExp)
        if (times == null) continue
        for (let time of times) {
          const ms = parseTimeToMs(time)
          if (ms == null) continue
          let targetLine = linesByMs.get(ms)
          if (!targetLine && sortedLines.length) {
            // Binary search nearest line within ±80ms tolerance for precision skew (e.g. 2-digit cs vs 3-digit ms)
            let lo = 0
            let hi = sortedLines.length - 1
            while (lo < hi) {
              const mid = (lo + hi) >> 1
              if (sortedLines[mid].time < ms) lo = mid + 1
              else hi = mid
            }
            let best = null
            let bestDist = 81
            for (const idx of [lo - 1, lo, lo + 1]) {
              if (idx < 0 || idx >= sortedLines.length) continue
              const d = Math.abs(sortedLines[idx].time - ms)
              if (d < bestDist) {
                bestDist = d
                best = sortedLines[idx]
              }
            }
            targetLine = best
          }
          if (targetLine) targetLine.extendedLyrics.push(text)
        }
      }
    }
  }
}

export default class LinePlayer {
  constructor({ globalOffset = 0, rate = 1, onPlay = function () {}, onSetLyric = function () {} } = {}) {
    this.tags = {}
    this.lines = []
    this.onPlay = onPlay
    this.onSetLyric = onSetLyric
    this.isPlay = false
    this.curLineNum = 0
    this.maxLine = 0
    this.globalOffset = globalOffset
    this.offset = 0
    this._performanceTime = 0
    this._startTime = 0
    this._rate = rate
    this.timeoutTools = new TimeoutTools()
  }

  _init() {
    if (this.lyric == null) this.lyric = ''
    if (this.extendedLyrics == null) this.extendedLyrics = []
    this._initTag()
    this._initLines()
    this.onSetLyric(this.lines, this.offset)
  }

  _initTag() {
    this.tags = {}
    for (let tag in tagRegMap) {
      const matches = this.lyric.match(new RegExp(`\\[${tagRegMap[tag]}:([^\\]]*)]`, 'i'))
      this.tags[tag] = (matches && matches[1]) || ''
    }
    if (this.tags.offset) {
      let offset = parseInt(this.tags.offset)
      if (Number.isNaN(offset)) offset = 0
      this.offset = offset
    } else {
      this.offset = 0
    }
  }

  _initLines() {
    this.lines = []
    const lines = this.lyric.split(/\r\n|\r|\n/)
    const linesByMs = new Map()
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      timeFieldExp.lastIndex = 0
      let result = timeFieldExp.exec(line)
      if (result) {
        const timeField = result[0]
        const text = line.replace(timeFieldExp, '').trim()
        const plantText = text.replace(awlrcTimeRxp, '').trim()
        if (text && plantText && plantText != '//') {
          const times = timeField.match(timeExp)
          if (times == null) continue
          for (let time of times) {
            const ms = parseTimeToMs(time)
            if (ms == null) continue
            const existing = linesByMs.get(ms)
            if (existing) {
              existing.extendedLyrics.push(text)
              continue
            }
            linesByMs.set(ms, {
              time: ms,
              text,
              extendedLyrics: [],
            })
          }
        }
      }
    }

    this.lines = Array.from(linesByMs.values())
    this.lines.sort((a, b) => {
      return a.time - b.time
    })
    for (const lrc of this.extendedLyrics) parseExtendedLyric(this.lines, linesByMs, lrc)
    this.maxLine = this.lines.length - 1
  }

  _getOffsetTime() {
    return this.globalOffset + this.offset
  }

  _rawCurrentTime() {
    return (getNow() - this._performanceTime) * this._rate + this._startTime
  }

  _currentTime() {
    return this._rawCurrentTime() + this._getOffsetTime()
  }

  _findCurLineNum(curTime, startIndex = 0) {
    const length = this.lines.length
    if (!length) return -1
    for (let index = startIndex; index < length; index++) {
      if (curTime < this.lines[index].time) return index - 1
    }
    return length - 1
  }

  _handleMaxLine() {
    this.onPlay(this.curLineNum, this.lines[this.curLineNum].text, this._currentTime())
    this.pause()
  }

  _refresh() {
    this.curLineNum++
    if (this.curLineNum > this.maxLine) return

    const curLine = this.lines[this.curLineNum]
    const currentTime = this._currentTime()
    const driftTime = currentTime - curLine.time

    if (this.curLineNum === 0 && driftTime < 0) {
      const delay = (curLine.time - currentTime) / this._rate
      this.curLineNum = -1
      if (this.isPlay) {
        this.timeoutTools.start(() => {
          if (!this.isPlay) return
          this._refresh()
        }, delay)
      }
      this.onPlay(-1, '', currentTime)
      return
    }

    if (this.curLineNum >= this.maxLine) {
      if (driftTime < 0) {
        this.curLineNum = Math.max(this._findCurLineNum(currentTime, 0), 0) - 1
        this._refresh()
        return
      }
      return this._handleMaxLine()
    }

    if (driftTime >= 0) {
      let nextLine = this.lines[this.curLineNum + 1]
      const delay = (nextLine.time - curLine.time - driftTime) / this._rate

      if (delay > 0) {
        if (this.isPlay) {
          this.timeoutTools.start(() => {
            if (!this.isPlay) return
            this._refresh()
          }, delay)
        }
        this.onPlay(this.curLineNum, curLine.text, currentTime)
        return
      }
      let newCurLineNum = this._findCurLineNum(currentTime, this.curLineNum + 1)
      if (newCurLineNum > this.curLineNum) this.curLineNum = newCurLineNum - 1
      this._refresh()
      return
    }

    this.curLineNum = Math.max(this._findCurLineNum(currentTime, 0), 0) - 1
    this._refresh()
  }

  play(curTime = 0) {
    if (!this.lines.length) return
    this.pause()
    this.isPlay = true

    this._performanceTime = getNow()
    this._startTime = curTime

    this.curLineNum = Math.max(this._findCurLineNum(this._currentTime()), 0) - 1

    this._refresh()
  }

  setTime(curTime) {
    if (!this.lines.length) return
    this.pause()

    this._performanceTime = getNow()
    this._startTime = curTime

    const currentTime = this._currentTime()
    this.curLineNum = this._findCurLineNum(currentTime)

    this.onPlay(this.curLineNum, this.lines[this.curLineNum]?.text ?? '', currentTime)
  }

  pause() {
    if (!this.isPlay) return
    this.isPlay = false
    this.timeoutTools.clear()
    if (this.curLineNum === this.maxLine) return
    const currentTime = this._currentTime()
    const curLineNum = this._findCurLineNum(currentTime)
    if (this.curLineNum !== curLineNum) {
      this.curLineNum = curLineNum
      this.onPlay(curLineNum, this.lines[curLineNum]?.text ?? '', currentTime)
    }
  }

  replay(curTime = this._rawCurrentTime()) {
    if (!this.lines.length) return
    if (!this.isPlay) return
    this.play(curTime)
  }

  setPlaybackRate(rate) {
    const currentTime = this._rawCurrentTime()
    this._rate = rate
    this.replay(currentTime)
  }

  setOffset(offset) {
    this.offset = offset
    this.replay()
  }

  setGlobalOffset(globalOffset) {
    this.globalOffset = globalOffset
    this.replay()
  }

  setLyric(lyric, extendedLyrics = []) {
    // console.log(extendedLyrics)
    if (this.isPlay) this.pause()
    this.lyric = lyric.replace(/\xA0/g, ' ')
    this.extendedLyrics = extendedLyrics.map((l) => l.replace(/\xA0/g, ' '))
    this._init()
  }

  setTimeoutTools(tools) {
    this.timeoutTools.clear()
    // console.log('set', tools)
    if (tools) {
      this.timeoutTools.setTimeout = tools.setTimeout
      this.timeoutTools.clearTimeout = tools.clearTimeout
      this.timeoutTools.nextTick = tools.nextTick
      this.timeoutTools.cancelNextTick = tools.cancelNextTick
    } else {
      this.timeoutTools.setTimeout = root.setTimeout.bind(root)
      this.timeoutTools.clearTimeout = root.clearTimeout.bind(root)
      this.timeoutTools.nextTick =
        typeof root.requestAnimationFrame === 'function'
          ? root.requestAnimationFrame.bind(root)
          : (cb) => root.setTimeout(cb, 16)
      this.timeoutTools.cancelNextTick =
        typeof root.cancelAnimationFrame === 'function'
          ? root.cancelAnimationFrame.bind(root)
          : root.clearTimeout.bind(root)
    }

    this.replay()
  }
}
