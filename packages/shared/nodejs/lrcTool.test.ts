import assert from 'node:assert/strict'
import test from 'node:test'

import { existTimeExp } from '../app/modules/music/utils.ts'
import { hasSyncedLyric } from '../app/modules/resources/lyricFallback.ts'
import { isValidLyric } from '../common/tools.ts'
import { buildLyrics, parseLyrics, parseTimeLabelToMs } from './lrcTool.ts'

test('parseTimeLabelToMs normalizes leading and trailing fractional zeros accurately', () => {
  assert.equal(parseTimeLabelToMs('01:02.05'), 62_050)
  assert.equal(parseTimeLabelToMs('01:02.050'), 62_050)
  assert.equal(parseTimeLabelToMs('01:02.005'), 62_005)
  assert.equal(parseTimeLabelToMs('01:02.5'), 62_500)
  assert.equal(parseTimeLabelToMs('01:02.50'), 62_500)
  assert.equal(parseTimeLabelToMs('01:02.500'), 62_500)
  assert.equal(parseTimeLabelToMs('01:02'), 62_000)
  assert.equal(parseTimeLabelToMs('01:02.00'), 62_000)
  assert.equal(parseTimeLabelToMs('01:02:03.45'), 3_723_450)
  assert.notEqual(parseTimeLabelToMs('01:02.05'), parseTimeLabelToMs('01:02.5'))
})

test('buildLyrics preserves [mm:ss] lines and aligns mismatched-precision translations without .05/.5 collisions', () => {
  const output = buildLyrics(
    {
      name: 'Test',
      singer: 'Artist',
      interval: '03:00',
      lyric: '[00:12]Integer timestamp\n[01:02.05]Fifty ms\n[01:02.50]Five hundred ms',
      tlyric:
        '[00:12]整数时间戳\n[01:02.050]五十毫秒\n[01:02.500]五百毫秒\n[01:02.005]不应误匹配',
      rlyric: '[00:12.00]zheng shu',
    },
    false,
    true,
    true
  )

  assert.match(output, /\[00:12\]整数时间戳/)
  assert.match(output, /\[01:02\.050\]五十毫秒/)
  assert.match(output, /\[01:02\.500\]五百毫秒/)
  assert.doesNotMatch(output, /不应误匹配/)
  assert.match(output, /\[00:12\.00\]zheng shu/)
})

test('parseLyrics accepts embedded [awlrc:...] entries using [mm:ss] timestamps without fractional ms', () => {
  const built = buildLyrics(
    {
      name: 'Test',
      singer: 'Artist',
      interval: '03:00',
      lyric: '[00:12]Hello',
      tlyric: '[00:12]你好',
      awlyric: '[00:12]<0,200>Hel<200,200>lo',
    },
    true,
    true,
    false
  )
  const parsed = parseLyrics(built)
  assert.equal(parsed.lyric, '[00:12]Hello')
  assert.equal(parsed.tlyric, '[00:12]你好')
  assert.equal(parsed.awlyric, '[00:12]<0,200>Hel<200,200>lo')
})

test('existTimeExp, hasSyncedLyric, and isValidLyric accept valid [mm:ss]/[hh:mm:ss] and reject non-timestamp brackets', () => {
  for (const valid of ['[00:12]Line', '[01:02.5]Line', '[01:02.500]Line', '[01:02:03]Long']) {
    assert.equal(existTimeExp.test(valid), true, `existTimeExp should match ${valid}`)
    assert.equal(hasSyncedLyric(valid), true, `hasSyncedLyric should match ${valid}`)
    assert.equal(isValidLyric(valid), true, `isValidLyric should match ${valid}`)
  }

  for (const invalid of ['Plain unsynced text', '[1: Remix 2024] Title', '[01:foo 2025] Bar', '']) {
    assert.equal(existTimeExp.test(invalid), false, `existTimeExp should reject ${invalid}`)
    assert.equal(hasSyncedLyric(invalid), false, `hasSyncedLyric should reject ${invalid}`)
    assert.equal(isValidLyric(invalid), false, `isValidLyric should reject ${invalid}`)
  }
})
