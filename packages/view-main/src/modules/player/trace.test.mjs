import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Node does not apply the bundler's .ts resolution for workspace subpaths.
registerHooks({
  resolve(name, ctx, next) {
    return next(name === '@any-listen/common/common' ? name + '.ts' : name, ctx)
  },
})
const { beginTrace, markTrace, playbackTrace, resetTrace } = await import('./trace.ts')

test('media stages are attributed to the selected playback and measure ended-to-playing gap', () => {
  let trace
  const off = playbackTrace.subscribe((value) => {
    trace = value
  })
  const a = beginTrace()
  markTrace('canplay')
  assert.equal(trace.stages.length, 1)
  markTrace('url', a)
  markTrace('ended')
  const b = beginTrace()
  markTrace('resolve-error', a)
  markTrace('url', b)
  for (const stage of ['loadstart', 'canplay', 'playing', 'waiting', 'error']) markTrace(stage)
  assert.deepEqual(
    trace.stages.map((s) => s.stage),
    ['resolve', 'url', 'loadstart', 'canplay', 'playing', 'waiting', 'error']
  )
  assert.equal(trace.id, b)
  assert.ok(trace.gapMs >= 0 && trace.gapMs !== null)
  resetTrace()
  assert.equal(trace, null)
  off()
})
