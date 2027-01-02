import assert from 'node:assert/strict'
import test from 'node:test'

import { applyLyricOffsetTag, applyOffsetToLyricBundle, parseLyricOffsetTag } from './lyricOffset.ts'

test('parseLyricOffsetTag parses signed offsets and does not over-match adjacent time tags', () => {
  assert.equal(parseLyricOffsetTag('[offset:250]\n[00:01.00]Hello'), 250)
  assert.equal(parseLyricOffsetTag('[offset:-120]\r\n[00:01.00]Hello'), -120)
  assert.equal(parseLyricOffsetTag('[offset:0][00:01.00]Hello'), 0)
  assert.equal(parseLyricOffsetTag('[00:01.00]No offset'), 0)
})

test('applyLyricOffsetTag replaces only the offset tag when sharing a line with a timestamp', () => {
  assert.equal(
    applyLyricOffsetTag('[offset:0][00:01.00]Hello', 300),
    '[offset:300][00:01.00]Hello'
  )
})

test('applyOffsetToLyricBundle propagates [offset:] to awlyric/tlyric/rlyric even when lyric already has an offset tag', () => {
  const result = applyOffsetToLyricBundle(
    {
      lyric: '[offset:0]\n[00:01.00]Hello',
      tlyric: '[00:01.00]你好',
      rlyric: null,
      awlyric: '[00:01.00]<0,200>Hel<200,200>lo',
    },
    -150
  )

  assert.equal(result.lyric, '[offset:-150]\n[00:01.00]Hello')
  assert.equal(result.tlyric, '[offset:-150]\n[00:01.00]你好')
  assert.equal(result.rlyric, null)
  assert.equal(result.awlyric, '[offset:-150]\n[00:01.00]<0,200>Hel<200,200>lo')
})
