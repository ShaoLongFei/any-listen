import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildWallLayout,
  computeWrappedPosition,
  createDwellController,
  findHitCardKey,
  stepWallMotion,
} from './ambientWallMotion.ts'

const createFakeTimers = () => {
  let now = 0
  let nextId = 1
  const queue = new Map()
  return {
    schedule(fn, ms) {
      const id = nextId++
      queue.set(id, { fn, runAt: now + ms })
      return id
    },
    cancel(id) {
      queue.delete(id)
    },
    advance(ms) {
      now += ms
      for (const [id, entry] of [...queue.entries()].sort((a, b) => a[1].runAt - b[1].runAt)) {
        if (entry.runAt <= now && queue.has(id)) {
          queue.delete(id)
          entry.fn()
        }
      }
    },
  }
}

test('stepWallMotion drifts bottom-left to top-right and decelerates smoothly when paused', () => {
  let state = { offsetX: 0, offsetY: 0, speedFactor: 1 }
  state = stepWallMotion(state, 0.1, false)
  assert.ok(state.offsetX > 0, 'x should move rightward')
  assert.ok(state.offsetY < 0, 'y should move upward')

  // Pause triggers smooth deceleration down to 0
  for (let i = 0; i < 20; i++) {
    state = stepWallMotion(state, 0.05, true)
  }
  assert.equal(state.speedFactor, 0)
  const pausedX = state.offsetX
  const pausedY = state.offsetY
  state = stepWallMotion(state, 0.1, true)
  assert.equal(state.offsetX, pausedX)
  assert.equal(state.offsetY, pausedY)

  // Resume smoothly accelerates back toward 1
  state = stepWallMotion(state, 0.05, false)
  assert.ok(state.speedFactor > 0 && state.speedFactor < 1)
  for (let i = 0; i < 25; i++) {
    state = stepWallMotion(state, 0.05, false)
  }
  assert.equal(state.speedFactor, 1)
})

test('buildWallLayout and computeWrappedPosition wrap cards cleanly across virtual field', () => {
  const comments = [
    { id: 'c1', text: '第一条热评内容很长可以分成好几行来展示', userName: '听众甲', likedCount: 120 },
    { id: 'c2', text: '第二条热评', userName: '听众乙', likedCount: 45 },
  ]
  const layout = buildWallLayout(comments, 1280, 720)
  assert.ok(layout.slots.length >= 9)
  assert.ok(layout.fieldW >= 1280)
  assert.ok(layout.fieldH >= 720)

  const pos = computeWrappedPosition(
    layout.slots[0],
    10000,
    -10000,
    layout.fieldW,
    layout.fieldH,
    layout.padX,
    layout.padY
  )
  assert.ok(pos.x >= -layout.padX && pos.x < layout.fieldW - layout.padX)
  assert.ok(pos.y >= -layout.padY && pos.y < layout.fieldH - layout.padY)

  const fiftyComments = Array.from({ length: 50 }, (_, i) => ({
    id: `c${i}`,
    text: `热评内容 ${i}`,
    userName: `听众${i}`,
    likedCount: 500 - i,
  }))
  const fullLayout = buildWallLayout(fiftyComments, 1280, 720)
  const uniqueIds = new Set(fullLayout.slots.map((s) => s.comment.id))
  assert.equal(uniqueIds.size, 50)

  // Wide viewport: horizontal & vertical wrap boundaries must clear all viewport edges
  const wideLayout = buildWallLayout(fiftyComments, 2560, 1440)
  assert.ok(wideLayout.fieldW - wideLayout.padX >= 2560)
  assert.ok(wideLayout.fieldH - wideLayout.padY >= 1440)
  assert.ok(wideLayout.padX >= 224)
  assert.ok(wideLayout.padY >= 200)
})

test('createDwellController ignores fast mouse sweeps, pauses after dwell, and resumes after leave grace', () => {
  const timers = createFakeTimers()
  const history = []
  const ctrl = createDwellController({
    enterDelayMs: 280,
    leaveDelayMs: 160,
    onChange: (key) => history.push(key),
    schedule: timers.schedule,
    cancel: timers.cancel,
  })

  // Fast sweep across card-1 (120ms < 280ms) should NOT pause
  ctrl.enter('card-1')
  timers.advance(120)
  ctrl.leave('card-1')
  timers.advance(300)
  assert.equal(ctrl.getActiveKey(), null)
  assert.deepEqual(history, [])

  // Dwell on card-2 (>= 280ms) activates pause
  ctrl.enter('card-2')
  timers.advance(279)
  assert.equal(ctrl.getActiveKey(), null)
  timers.advance(1)
  assert.equal(ctrl.getActiveKey(), 'card-2')
  assert.deepEqual(history, ['card-2'])

  // Moving directly to card-3 within leave grace keeps wall paused and switches smoothly
  ctrl.leave('card-2')
  timers.advance(80)
  ctrl.enter('card-3')
  timers.advance(200)
  assert.equal(ctrl.getActiveKey(), 'card-3')
  assert.deepEqual(history, ['card-2', 'card-3'])

  // Leaving card-3 resumes after 160ms grace
  ctrl.leave('card-3')
  timers.advance(159)
  assert.equal(ctrl.getActiveKey(), 'card-3')
  timers.advance(1)
  assert.equal(ctrl.getActiveKey(), null)
  assert.deepEqual(history, ['card-2', 'card-3', null])

  // clear() immediately releases without waiting for leave grace (e.g. wheel/drag)
  ctrl.enter('card-4')
  timers.advance(280)
  assert.equal(ctrl.getActiveKey(), 'card-4')
  ctrl.clear()
  assert.equal(ctrl.getActiveKey(), null)
})

test('findHitCardKey resolves coordinate hits and favors topmost card', () => {
  const rects = [
    { key: 'a', left: 100, top: 100, right: 324, bottom: 210 },
    { key: 'b', left: 280, top: 150, right: 504, bottom: 260 },
  ]
  assert.equal(findHitCardKey(rects, 150, 120), 'a')
  assert.equal(findHitCardKey(rects, 300, 180), 'b')
  assert.equal(findHitCardKey(rects, 50, 50), null)
})
