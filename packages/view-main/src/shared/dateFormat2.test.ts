import assert from 'node:assert/strict'
import test from 'node:test'

import { formatRelativeDate, type RelativeDateKey } from './dateFormat2'

const translate = (key: RelativeDateKey, values: { num: number }): string => `${key}:${values.num}`

test('formatRelativeDate clamps negative elapsed time caused by clock skew to 0 seconds', () => {
  const now = 1_700_000_000_000
  const fiveSecondsAhead = now + 5_000
  const twoMinutesAhead = now + 120_000

  assert.equal(formatRelativeDate(fiveSecondsAhead, translate, now), 'date_format_second:0')
  assert.equal(formatRelativeDate(twoMinutesAhead, translate, now), 'date_format_second:0')
})

test('formatRelativeDate formats seconds, minutes, hours, and older dates accurately', () => {
  const now = 1_700_000_000_000

  assert.equal(formatRelativeDate(now - 30_000, translate, now), 'date_format_second:30')
  assert.equal(formatRelativeDate(now - 5 * 60_000, translate, now), 'date_format_minute:5')
  assert.equal(formatRelativeDate(now - 3 * 3600_000, translate, now), 'date_format_hour:3')
  // Older than 24h falls back to formatted calendar date
  const older = formatRelativeDate(now - 2 * 86400_000, translate, now)
  assert.match(older, /^\d{4}-\d{2}-\d{2}/)
})
