import assert from 'node:assert/strict'
import test from 'node:test'

import { planSuccessors } from './successors.ts'

const tracks = [...'abcdef'].map((itemId) => ({ itemId, musicInfo: { id: itemId }, played: false, playLater: false }))
const baseState = {
  upNext: [],
  items: tracks,
  shuffleOrder: ['a', 'e', 'c', 'f', 'b', 'd'],
  playMusicInfo: tracks[0],
  lastMainItemId: 'a',
  dislikeIds: new Set(),
  playHistoryList: [],
  playInfo: { lastTrackId: 'a', historyIndex: -1 },
  isPlayedStop: false,
}
const ids = (plan) => plan.map((x) => x.info.itemId)

test('lookahead respects order, end and dislikes', () => {
  assert.deepEqual(ids(planSuccessors({ ...baseState, dislikeIds: new Set(['b']) }, 'list')), ['c', 'd', 'e'])
  assert.deepEqual(
    ids(planSuccessors({ ...baseState, playMusicInfo: tracks[5], lastMainItemId: 'f', playInfo: { lastTrackId: 'f', historyIndex: -1 } }, 'list')),
    []
  )
})

test('deterministic shuffleOrder drives random lookahead identically across steps; history precedes shuffleOrder', () => {
  const picks = planSuccessors(baseState, 'random', 3)
  assert.deepEqual(ids(picks), ['e', 'c', 'f'])

  const afterFirst = planSuccessors({ ...baseState, playMusicInfo: picks[0].info, lastMainItemId: picks[0].info.itemId }, 'random', 2)
  assert.deepEqual(ids(afterFirst), ['c', 'f'])

  const withHistory = planSuccessors(
    { ...baseState, playHistoryList: [{ id: 'a', time: 1 }, { id: 'f', time: 2 }], playInfo: { lastTrackId: 'a', historyIndex: 0 } },
    'random',
    3
  )
  assert.equal(withHistory[0].info.itemId, 'f')
  assert.equal(withHistory[0].historyIndex, 1)
})

test('bounded loops and disabled advancement admit no speculative fourth item', () => {
  assert.deepEqual(
    ids(planSuccessors({ ...baseState, playMusicInfo: tracks[4], lastMainItemId: 'e', playInfo: { lastTrackId: 'e', historyIndex: -1 } }, 'listLoop')),
    ['f', 'a', 'b']
  )
  assert.deepEqual(ids(planSuccessors(baseState, 'singleLoop')), ['a'])
  assert.deepEqual(planSuccessors({ ...baseState, isPlayedStop: true }, 'random'), [])
  assert.deepEqual(planSuccessors(baseState, 'none'), [])
})

test('removed or disliked entries in shuffleOrder are skipped deterministically', () => {
  assert.deepEqual(ids(planSuccessors({ ...baseState, dislikeIds: new Set(['e']) }, 'random', 3)), ['c', 'f', 'b'])
  assert.deepEqual(
    ids(planSuccessors({ ...baseState, items: tracks.filter((x) => x.itemId !== 'e') }, 'random', 3)),
    ['c', 'f', 'b']
  )
})

test('explicit upNext bucket drains before returning to lastMainItemId in main items', () => {
  const upNext = tracks.slice(3).map((x) => ({ ...x, playLater: true }))
  assert.deepEqual(
    ids(
      planSuccessors(
        {
          ...baseState,
          upNext,
          items: tracks.slice(0, 3),
          playMusicInfo: upNext[1],
          lastMainItemId: 'a',
        },
        'list',
        3
      )
    ),
    ['f', 'd', 'b']
  )
})

test('explicit lookahead limit expands successor queue beyond default 3', () => {
  assert.deepEqual(ids(planSuccessors(baseState, 'list', 8)), ['b', 'c', 'd', 'e', 'f'])
})
