import assert from 'node:assert/strict'
import test from 'node:test'

import { planSuccessors } from './successors.ts'

const tracks = [...'abcdef'].map((itemId) => ({ itemId, musicInfo: { id: itemId }, played: false, playLater: false }))
const state = {
  playList: tracks,
  playMusicInfo: tracks[0],
  dislikeIds: new Set(),
  playHistoryList: [],
  playInfo: { lastTrackId: 'a', historyIndex: -1 },
}
const ids = (plan) => plan.map((x) => x.info.itemId)
test('lookahead respects order, end and dislikes', () => {
  assert.deepEqual(ids(planSuccessors({ ...state, dislikeIds: new Set(['b']) }, 'list')), ['c', 'd', 'e'])
  assert.deepEqual(ids(planSuccessors({ ...state, playInfo: { lastTrackId: 'f' } }, 'list')), [])
})
test('shuffle consumes the reserved tail; history precedes random selection', () => {
  const picks = planSuccessors(state, 'random')
  assert.equal(new Set(ids(picks)).size, 3)
  assert.deepEqual(
    ids(planSuccessors({ ...state, playMusicInfo: picks[0].info }, 'random', picks.slice(1))).slice(0, 2),
    ids(picks.slice(1))
  )
  assert.equal(
    planSuccessors({ ...state, playHistoryList: [{ id: 'a' }, { id: 'f' }], playInfo: { historyIndex: 0 } }, 'random')[0]
      .historyIndex,
    1
  )
})
test('bounded loops and disabled advancement admit no speculative fourth item', () => {
  assert.deepEqual(ids(planSuccessors({ ...state, playInfo: { lastTrackId: 'e' } }, 'listLoop')), ['f', 'a', 'b'])
  assert.deepEqual(ids(planSuccessors(state, 'singleLoop')), ['a'])
  assert.deepEqual(planSuccessors({ ...state, isPlayedStop: true }, 'random'), [])
  assert.deepEqual(planSuccessors(state, 'none'), [])
})
test('removed or disliked reservations are not consumed', () => {
  const picks = planSuccessors(state, 'random')
  const invalid = picks[0].info.itemId
  assert.ok(!ids(planSuccessors({ ...state, dislikeIds: new Set([invalid]) }, 'random', picks)).includes(invalid))
  assert.ok(
    !ids(planSuccessors({ ...state, playList: tracks.filter((x) => x.itemId !== invalid) }, 'random', picks)).includes(invalid)
  )
})
test('play later drains before returning to last regular track', () => {
  const later = tracks.slice(3).map((x) => ({ ...x, playLater: true }))
  assert.deepEqual(
    ids(planSuccessors({ ...state, playList: [...later, ...tracks.slice(0, 3)], playMusicInfo: later[1] }, 'list')),
    ['f', 'd', 'b']
  )
})
test('explicit lookahead limit expands successor queue beyond default 3', () => {
  assert.deepEqual(ids(planSuccessors(state, 'list', [], 8)), ['b', 'c', 'd', 'e', 'f'])
})
