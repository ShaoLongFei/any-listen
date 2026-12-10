import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Exercise the app lifecycle with in-memory IPC and a manual clock (no browser or live source).
const events = new Map(),
  timers = new Map(),
  calls = [],
  held = new Map()
const on = (key, fn) => events.set(key, fn)
const setting = { 'player.audioPrefetch': false, 'onlineResource.enable': true }
let resolveDetail
const env = (globalThis.chartTest = {
  onRelease: (fn) => on('release', fn),
  onDesconnected: (fn) => on('disconnect', fn),
  extensionEvent: { on },
  settingEvent: { on },
  settingState: { setting },
  extensionState: {
    resourceList: {
      resources: {
        topSongs: [
          { extensionId: 'a', id: 'source' },
          { extensionId: 'b', id: 'source' },
        ],
      },
    },
  },
  getData: async () => [{ id: 'same' }],
  topSongsDetail: async (args) => {
    calls.push(args)
    if (calls.length === 3)
      return new Promise((r) => {
        resolveDetail = r
      })
    return { list: [{ id: 'track' }] }
  },
  claimFirstTrack: (key, track) => {
    held.set(key, track)
    return () => held.delete(key)
  },
})
let seq = 0
globalThis.window = {
  setTimeout: (fn) => {
    timers.set(++seq, fn)
    return seq
  },
}
globalThis.clearTimeout = (id) => timers.delete(id)
const stub =
  'data:text/javascript,' + encodeURIComponent('export const {' + Object.keys(env).join(',') + '} = globalThis.chartTest;')
registerHooks({
  resolve(name, ctx, next) {
    return name.startsWith('@/') || name === '../preparation' ? { url: stub, shortCircuit: true } : next(name, ctx)
  },
})
const { initChartPreparation } = await import('./chartPreparation.ts')
function advance() {
  const [id, fn] = timers.entries().next().value
  timers.delete(id)
  fn()
}
test('all chart sources acquire independent first-rank owners only while enabled and connected', async () => {
  initChartPreparation()
  events.get('inited')()
  assert.equal(timers.size, 0)
  setting['player.audioPrefetch'] = true
  events.get('updated')(['player.audioPrefetch'])
  advance()
  await new Promise(setImmediate)
  assert.deepEqual([...held.keys()], ['chart:a:source:same', 'chart:b:source:same'])
  assert.ok(calls.every((c) => c.page === 1 && c.limit === 1))
  events.get('disconnect')()
  assert.equal(held.size, 0)
  assert.equal(timers.size, 0)
  events.get('inited')()
  advance()
  await new Promise(setImmediate)
  events.get('release')()
  resolveDetail?.({ list: [{ id: 'stale' }] })
  await new Promise(setImmediate)
  assert.equal(held.size, 0)
  assert.equal(timers.size, 0)
})
