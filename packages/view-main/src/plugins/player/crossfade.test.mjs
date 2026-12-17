import assert from 'node:assert/strict'
import test from 'node:test'

import { equalPowerGains } from './crossfade.ts'

test('equalPowerGains follows equal-power sin/cos curve without mid-transition loudness dip', () => {
  const start = equalPowerGains(0, 0.8)
  assert.ok(Math.abs(start.outgoing - 0.8) < 1e-6)
  assert.ok(Math.abs(start.incoming - 0) < 1e-6)

  const mid = equalPowerGains(0.5, 1)
  // At p=0.5, cos(pi/4)^2 + sin(pi/4)^2 = 1 (equal power)
  assert.ok(Math.abs(mid.outgoing ** 2 + mid.incoming ** 2 - 1) < 1e-6)
  assert.ok(mid.outgoing > 0.7 && mid.incoming > 0.7)

  const end = equalPowerGains(1, 0.8)
  assert.ok(Math.abs(end.outgoing) < 1e-6)
  assert.ok(Math.abs(end.incoming - 0.8) < 1e-6)
})

test('equalPowerGains clamps out-of-range progress and baseVolume safely', () => {
  assert.deepEqual(equalPowerGains(-0.5, 1.5), { outgoing: 1, incoming: 0 })
  assert.equal(equalPowerGains(2, 0.5).incoming, 0.5)
  assert.equal(equalPowerGains(Number.NaN, 0.6).outgoing, 0.6)
})
