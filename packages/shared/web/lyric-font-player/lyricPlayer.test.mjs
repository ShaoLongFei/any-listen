import assert from 'node:assert/strict'
import test from 'node:test'

import FontPlayer from './font-player.js'
import Lyric from './index.js'
import LinePlayer from './line-player.js'

const createMockDomEnv = () => {
  const makeElement = (tag) => {
    const classes = new Set()
    return {
      tagName: tag.toUpperCase(),
      children: [],
      style: {},
      textContent: '',
      className: '',
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
      },
      appendChild(child) {
        this.children.push(child)
        return child
      },
    }
  }

  class MockKeyframeEffect {
    constructor(target, keyframes, options) {
      this.target = target
      this.keyframes = keyframes
      this.options = options
    }
  }

  class MockAnimation {
    constructor(effect) {
      this.effect = effect
      this.playState = 'idle'
      this.currentTime = null
      this.listeners = new Map()
    }
    play() {
      this.playState = 'running'
      if (this.currentTime === null) this.currentTime = 0
    }
    pause() {
      if (this.playState === 'running') this.playState = 'paused'
    }
    cancel() {
      this.playState = 'idle'
      this.currentTime = null
    }
    addEventListener(name, fn) {
      const list = this.listeners.get(name) ?? []
      list.push(fn)
      this.listeners.set(name, list)
    }
  }

  const prevDoc = globalThis.document
  const prevAnim = globalThis.Animation
  const prevEffect = globalThis.KeyframeEffect

  globalThis.document = {
    createElement: makeElement,
    timeline: {},
  }
  globalThis.Animation = MockAnimation
  globalThis.KeyframeEffect = MockKeyframeEffect

  return () => {
    globalThis.document = prevDoc
    globalThis.Animation = prevAnim
    globalThis.KeyframeEffect = prevEffect
  }
}

test('LinePlayer parses [mm:ss] timestamps without fractional ms in main and extended lyrics', () => {
  let parsed = []
  const lp = new LinePlayer({
    onSetLyric(lines) {
      parsed = lines
    },
  })

  lp.setLyric(
    '[00:05]First line\n[00:12][01:02:03]Repeated line\n[00:20.5]Half second',
    ['[00:05]第一句\n[00:12]重复句\n[00:20.500]半秒']
  )

  assert.equal(parsed.length, 4)
  assert.deepEqual(
    parsed.map((l) => ({ time: l.time, text: l.text, ext: l.extendedLyrics })),
    [
      { time: 5_000, text: 'First line', ext: ['第一句'] },
      { time: 12_000, text: 'Repeated line', ext: ['重复句'] },
      { time: 20_500, text: 'Half second', ext: ['半秒'] },
      { time: 3_723_000, text: 'Repeated line', ext: [] },
    ]
  )
})

test('LinePlayer handles 1-line lyric without premature highlight at t=0 and setTime before line 0', () => {
  const events = []
  const lp = new LinePlayer({
    onPlay(line, text) {
      events.push({ line, text })
    },
  })

  lp.setLyric('[00:15.00]Instrumental')
  lp.play(0)
  assert.deepEqual(events, [{ line: -1, text: '' }])
  assert.equal(lp.isPlay, true)
  lp.pause()

  // setTime before first line highlights -1 (nothing active) instead of line 0
  events.length = 0
  lp.setTime(5_000)
  assert.deepEqual(events, [{ line: -1, text: '' }])

  // setTime at exact timestamp of line 0 highlights line 0
  events.length = 0
  lp.setTime(15_000)
  assert.deepEqual(events, [{ line: 0, text: 'Instrumental' }])

  // setTime(0) when line 0 starts at 00:00.00 highlights line 0
  events.length = 0
  lp.setLyric('[00:00.00]Immediate start\n[00:05.00]Next')
  lp.setTime(0)
  assert.deepEqual(events, [{ line: 0, text: 'Immediate start' }])
})

test('LinePlayer instances use isolated TimeoutTools instead of a shared singleton', () => {
  const lp1 = new LinePlayer()
  const lp2 = new LinePlayer()
  assert.notEqual(lp1.timeoutTools, lp2.timeoutTools)

  let cleared1 = 0
  lp1.timeoutTools.clear = () => {
    cleared1 += 1
  }
  lp2.setLyric('[00:05.00]Hello\n[00:10.00]World')
  lp2.play(0)
  lp2.pause()
  assert.equal(cleared1, 0)
})

test('FontPlayer preserves animation.currentTime on idle seek/resume, handles pause/rate safely, and resets vertical bg', () => {
  const restore = createMockDomEnv()
  try {
    const fp = new FontPlayer({
      time: 1_000,
      rate: 1,
      lyric: '<0,500>Hel<500,1000>lo',
      isVertical: false,
    })

    // Seek 400ms into second word (which starts at 500ms -> curTime = 900ms, drift ~= 400ms)
    fp.play(900)
    assert.equal(fp.fonts[0].dom.style.backgroundSize, '100% 100%')
    assert.equal(fp.fonts[1].animation.playState, 'running')
    assert.ok(
      fp.fonts[1].animation.currentTime >= 400 && fp.fonts[1].animation.currentTime < 450,
      `expected currentTime ~= 400ms, got ${fp.fonts[1].animation.currentTime}`
    )

    // setPlaybackRate and pause must not throw (even at maxFontNum)
    assert.doesNotThrow(() => fp.setPlaybackRate(1.5))
    fp.curFontNum = -1
    fp.isPlay = true
    assert.doesNotThrow(() => fp.pause())

    // Vertical mode resets backgroundSize to '100% 0'
    const fpVert = new FontPlayer({
      time: 0,
      rate: 1,
      lyric: '<0,500>竖<500,500>排',
      isVertical: true,
    })
    fpVert.reset()
    assert.equal(fpVert.fonts[0].dom.style.backgroundSize, '100% 0')
    assert.equal(fpVert.fonts[1].dom.style.backgroundSize, '100% 0')
  } finally {
    restore()
  }
})

test('Lyric detects awlyric even when line 0 is a plain credit line, strips <t,d> tags, finishes sung lines, and uses 0 globalOffset', () => {
  const restore = createMockDomEnv()
  try {
    let emittedLines = []
    const played = []
    const lrc = new Lyric({
      onSetLyric(lines) {
        emittedLines = lines
      },
      onPlay(line, text) {
        played.push({ line, text })
      },
    })

    lrc.setLyric(
      '[00:00.00]作词 : 测试\n[00:05.00]<0,300>你<300,400>好\n[00:10.00]<0,500>世<500,500>界',
      []
    )

    assert.equal(lrc.isLineMode, false)
    assert.equal(lrc.linePlayer.globalOffset, 0)
    assert.deepEqual(
      emittedLines.map((l) => l.text),
      ['作词 : 测试', '你好', '世界']
    )

    // Playing line 1 emits clean text without raw <0,300> tags
    lrc.setTime(5_100)
    assert.equal(played.at(-1)?.line, 1)
    assert.equal(played.at(-1)?.text, '你好')

    // Advancing to line 2 finishes line 1 (marks played & fills spans) instead of resetting it
    lrc.setTime(10_100)
    assert.equal(played.at(-1)?.line, 2)
    assert.equal(played.at(-1)?.text, '世界')
    assert.equal(lrc._lineFonts[1].lineContent.classList.contains('played'), true)
    assert.equal(lrc._lineFonts[1].fonts[0].dom.style.backgroundSize, '100% 100%')
  } finally {
    restore()
  }
})
