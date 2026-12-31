import assert from 'node:assert/strict'
import test from 'node:test'

import {
  badgeColorForPct,
  formatMarkdownSummary,
  makeShieldsBadge,
  mergeCoverageMaps,
  parseLcov,
  serializeLcov,
  shouldIncludeFile,
  summarizeCoverage,
} from './coverage.mjs'

test('shouldIncludeFile filters out tests, vendor bundles, and build artifacts', () => {
  assert.equal(shouldIncludeFile('packages/shared/app/modules/roam/engine.ts', 'node'), true)
  assert.equal(shouldIncludeFile('packages/shared/app/modules/roam/roam.test.ts', 'node'), false)
  assert.equal(shouldIncludeFile('packages/shared/app/modules/catalog/providerBundle.js', 'node'), false)
  assert.equal(shouldIncludeFile('packages/shared/theme/skins-meta.js', 'node'), false)
  assert.equal(shouldIncludeFile('packages/shared/host-core/src/__tests__/preload.test.ts', 'node'), false)
  assert.equal(shouldIncludeFile('packages/web-server/server/app.js', 'node'), false)
  assert.equal(shouldIncludeFile('packages/mobile/lib/theme/app_skin.dart', 'mobile'), true)
  assert.equal(shouldIncludeFile('packages/mobile/lib/models/track.g.dart', 'mobile'), false)
})

test('parseLcov, mergeCoverageMaps, summarizeCoverage, and serializeLcov preserve max hits across runs', () => {
  const lcovA = [
    'TN:',
    'SF:packages/shared/common/foo.ts',
    'FN:1,alpha',
    'FNDA:2,alpha',
    'BRDA:2,0,0,1',
    'BRDA:2,0,1,0',
    'DA:1,1',
    'DA:2,0',
    'DA:3,1',
    'end_of_record',
    'SF:packages/shared/common/foo.test.ts',
    'DA:1,5',
    'end_of_record',
  ].join('\n')

  const lcovB = [
    'TN:',
    'SF:packages/shared/common/foo.ts',
    'FN:1,alpha',
    'FNDA:0,alpha',
    'BRDA:2,0,1,3',
    'DA:1,1',
    'DA:2,4',
    'DA:3,0',
    'end_of_record',
  ].join('\n')

  const merged = mergeCoverageMaps(parseLcov(lcovA), parseLcov(lcovB))
  assert.equal(merged.size, 1)
  const summary = summarizeCoverage(merged)
  assert.equal(summary.files, 1)
  assert.deepEqual(summary.lines, { hit: 3, found: 3, pct: 100 })
  assert.deepEqual(summary.functions, { hit: 1, found: 1, pct: 100 })
  assert.deepEqual(summary.branches, { hit: 2, found: 2, pct: 100 })
  assert.equal(summary.packages['packages/shared/common'].lines.pct, 100)

  const roundTrip = parseLcov(serializeLcov(merged))
  assert.deepEqual(summarizeCoverage(roundTrip).lines, summary.lines)
})

test('mobile LCOV prefixing and Shields badge colors work as expected', () => {
  const dartLcov = [
    'SF:lib/theme/skin_registry.dart',
    'DA:10,1',
    'DA:11,0',
    'end_of_record',
  ].join('\n')
  const map = parseLcov(dartLcov, { suite: 'mobile', prefix: 'packages/mobile/' })
  const summary = summarizeCoverage(map)
  assert.equal(summary.files, 1)
  assert.deepEqual(summary.lines, { hit: 1, found: 2, pct: 50 })
  assert.equal(badgeColorForPct(85), 'brightgreen')
  assert.equal(badgeColorForPct(72.5), 'green')
  assert.equal(badgeColorForPct(61), 'yellowgreen')
  assert.equal(badgeColorForPct(50), 'yellow')
  assert.equal(badgeColorForPct(42), 'orange')
  assert.equal(badgeColorForPct(20), 'red')

  const badge = makeShieldsBadge('coverage', 74.26)
  assert.deepEqual(badge, {
    schemaVersion: 1,
    label: 'coverage',
    message: '74.3%',
    color: 'green',
  })

  const md = formatMarkdownSummary({ total: summary, node: null, mobile: summary })
  assert.match(md, /Flutter \/ Dart/)
  assert.match(md, /50\.00%/)
})
