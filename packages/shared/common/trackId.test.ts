import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildTrackId,
  buildTrackIdFromMusicInfo,
  canonicalizeTrackId,
  extractPlatformTrackRef,
  isCanonicalTrackId,
  isKnownPlatformId,
  parseTrackId,
  tryExtractPlatformTrackRef,
} from './trackId'

test('buildTrackId formats all 5 platforms canonically and is idempotent', () => {
  assert.equal(buildTrackId({ platform: 'wy', songId: '186016' }), 'wy:186016')
  assert.equal(buildTrackId({ platform: 'wy', songId: 'wy_186016' }), 'wy:186016')
  assert.equal(buildTrackId({ platform: 'wy', songId: 'wy:wy_186016' }), 'wy:186016')

  assert.equal(buildTrackId({ platform: 'tx', songMid: '0039MnYb0qxYhV', songId: '97773' }), 'tx:0039MnYb0qxYhV')
  assert.equal(buildTrackId({ platform: 'tx', songMid: 'tx_0039MnYb0qxYhV' }), 'tx:0039MnYb0qxYhV')

  assert.equal(buildTrackId({ platform: 'kw', songId: '228908' }), 'kw:228908')
  assert.equal(buildTrackId({ platform: 'mg', songId: '60054701923' }), 'mg:60054701923')

  // kg variants: audioId+hash, empty/zero audioId -> hash fallback, audioId-only fallback
  assert.equal(buildTrackId({ platform: 'kg', audioId: '12345', fileHash: 'AABBCCDD11223344' }), 'kg:12345:AABBCCDD11223344')
  assert.equal(buildTrackId({ platform: 'kg', audioId: '', fileHash: 'AABBCCDD11223344' }), 'kg:hash:AABBCCDD11223344')
  assert.equal(buildTrackId({ platform: 'kg', audioId: '0', fileHash: 'AABBCCDD11223344' }), 'kg:hash:AABBCCDD11223344')
  assert.equal(buildTrackId({ platform: 'kg', fileHash: 'AABBCCDD11223344' }), 'kg:hash:AABBCCDD11223344')
  assert.equal(buildTrackId({ platform: 'kg', audioId: '99' }), 'kg:99')
  assert.equal(buildTrackId({ platform: 'kg', audioId: 'kg_99' }), 'kg:99')
})

test('canonicalizeTrackId eliminates legacy double prefixes and preserves kg hashes', () => {
  const cases: Array<[string, string | undefined, string]> = [
    ['wy_123', undefined, 'wy:123'],
    ['wy:123', 'wy', 'wy:123'],
    ['wy:wy_123', 'wy', 'wy:123'],
    ['tx_001mid', undefined, 'tx:001mid'],
    ['abc_001', 'tx', 'tx:abc_001'],
    ['kg_12345_AABBCCDD', undefined, 'kg:12345:AABBCCDD'],
    ['kg:kg_12345_AABBCCDD', 'kg', 'kg:12345:AABBCCDD'],
    ['kg_0_AABBCCDD', 'kg', 'kg:hash:AABBCCDD'],
    ['kg__AABBCCDD', 'kg', 'kg:hash:AABBCCDD'],
    ['kg:hash:AABBCCDD', 'kg', 'kg:hash:AABBCCDD'],
    ['  kg_99  ', 'kg', 'kg:99'],
    ['kg:kg_99', 'kg', 'kg:99'],
    ['kw_777', undefined, 'kw:777'],
    ['mg_888', undefined, 'mg:888'],
  ]

  for (const [raw, hint, expected] of cases) {
    const actual = canonicalizeTrackId(raw, hint)
    assert.equal(actual, expected, `raw=${raw} hint=${String(hint)}`)
    assert.equal(canonicalizeTrackId(actual, hint), expected, `idempotent raw=${raw}`)
    assert.equal(isCanonicalTrackId(actual), true, `isCanonical raw=${raw}`)
  }
})

test('parseTrackId rejects malformed, legacy, and double-prefixed identifiers', () => {
  assert.deepEqual(parseTrackId('wy:186016'), { platform: 'wy', nativeId: '186016' })
  assert.deepEqual(parseTrackId('kg:12345:AABBCCDD'), {
    platform: 'kg',
    nativeId: '12345:AABBCCDD',
    audioId: '12345',
    fileHash: 'AABBCCDD',
  })
  assert.deepEqual(parseTrackId('kg:hash:AABBCCDD'), {
    platform: 'kg',
    nativeId: 'hash:AABBCCDD',
    fileHash: 'AABBCCDD',
  })
  assert.deepEqual(parseTrackId('kg:99'), {
    platform: 'kg',
    nativeId: '99',
    audioId: '99',
  })

  for (const bad of ['', 'wy_186016', 'wy:', ':186016', 'wy:wy_186016', 'kg:kg_99', 'kg:0', 'kg:0:AABB', 'kg:hash:', 'wy:12 34']) {
    assert.equal(parseTrackId(bad), null, `expected null for "${bad}"`)
    assert.equal(isCanonicalTrackId(bad), false, `expected false for "${bad}"`)
  }
})

test('buildTrackIdFromMusicInfo and extractPlatformTrackRef handle all 5 platforms accurately', () => {
  assert.equal(isKnownPlatformId('wy'), true)
  assert.equal(isKnownPlatformId('custom'), false)

  const kgFromComposite = buildTrackIdFromMusicInfo({
    id: 'kg_555_DEADBEEF00112233',
    meta: { source: 'kg', musicId: '555' },
  })
  assert.equal(kgFromComposite, 'kg:555:DEADBEEF00112233')

  const kgHashOnly = buildTrackIdFromMusicInfo({
    id: 'kg_0_DEADBEEF00112233',
    meta: { source: 'kg', musicId: '0', hash: 'DEADBEEF00112233' },
  })
  assert.equal(kgHashOnly, 'kg:hash:DEADBEEF00112233')

  const txRef = extractPlatformTrackRef({
    id: 'tx_0039MnYb0qxYhV',
    meta: {
      source: 'tx',
      musicId: '0039MnYb0qxYhV',
      songId: '97773',
      strMediaMid: '0039MnYb0qxYhV',
      albumMid: '000MkMni19ClKG',
    },
  })
  assert.deepEqual(txRef, {
    platform: 'tx',
    songMid: '0039MnYb0qxYhV',
    songId: '97773',
    mediaMid: '0039MnYb0qxYhV',
    albumMid: '000MkMni19ClKG',
  })

  assert.equal(tryExtractPlatformTrackRef({ id: 'e2e_1', meta: { source: 'e2e', musicId: '1' } }), null)
  assert.throws(() => extractPlatformTrackRef({ id: 'e2e_1', meta: { source: 'e2e', musicId: '1' } }))
})
