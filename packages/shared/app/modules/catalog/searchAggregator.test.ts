import assert from 'node:assert/strict'
import test from 'node:test'

import {
  aggregateSearchResults,
  aggregateTrackList,
  extractVersionTags,
  formatQualityBadge,
  getPlatformShortLabel,
  getQualityRank,
  getTrackBestQuality,
  isDurationCompatible,
  isLikelyPreviewTrack,
  normalizeText,
  normalizeTitle,
  parseDurationSec,
  primaryArtist,
} from './searchAggregator'

const makeTrack = (
  overrides: Partial<AnyListen.Music.MusicInfoOnline> & {
    id: string
    name: string
    singer: string
    source: string
    albumName?: string
    picUrl?: string | null
    qualitys?: AnyListen.Music.MusicQualityType
    year?: number
    isPreview?: boolean
    ext?: string
    bitrateLabel?: string | null
  }
): AnyListen.Music.MusicInfoOnline => {
  const {
    id,
    name,
    singer,
    source,
    interval = '04:29',
    albumName = '叶惠美',
    picUrl = 'https://example.com/cover.jpg',
    qualitys = { '320k': { sizeStr: '10.2MB' } },
    year,
    isPreview,
    ext,
    bitrateLabel,
  } = overrides

  const meta: AnyListen.Music.MusicInfoMeta_online = {
    source,
    musicId: id,
    albumName,
    picUrl,
    qualitys,
    createTime: 0,
    updateTime: 0,
    posTime: 0,
  }
  if (year !== undefined) meta.year = year
  if (isPreview !== undefined) meta.isPreview = isPreview
  if (ext !== undefined) meta.ext = ext
  if (bitrateLabel !== undefined) meta.bitrateLabel = bitrateLabel

  return {
    id,
    name,
    singer,
    interval,
    meta,
  }
}

test('normalization handles NFKC/fullwidth, punctuation, featured artists, and editorial suffixes', () => {
  assert.equal(normalizeText('  Jay Chou — 晴天！ '), 'jaychou晴天')
  assert.equal(normalizeText('Ｊａｙ　Ｃｈｏｕ'), 'jaychou')
  assert.equal(primaryArtist('周杰伦 / 梁心颐'), '周杰伦')
  assert.equal(primaryArtist('周杰伦 feat. 费玉清'), '周杰伦')
  assert.equal(normalizeTitle('晴天 (完整版)'), '晴天')
  assert.equal(normalizeTitle('晴天 (电影《不能说的秘密》插曲)'), '晴天')
  assert.equal(normalizeTitle('晴天 (Live)'), '晴天')
  assert.equal(normalizeTitle('晴天 - Live版'), '晴天')
  assert.equal(normalizeTitle('Stay Alive'), 'stayalive')
  assert.deepEqual(extractVersionTags('Stay Alive'), [])
  assert.deepEqual(extractVersionTags('晴天 (Live)'), ['live'])
  assert.deepEqual(extractVersionTags('晴天 - 现场版'), ['live'])
  assert.deepEqual(extractVersionTags('晴天 (Acoustic)'), ['acoustic'])
  assert.deepEqual(extractVersionTags('晴天 (不插电版)'), ['acoustic'])
  assert.deepEqual(extractVersionTags('晴天 (电影原声带)'), [])
  assert.deepEqual(extractVersionTags('晴天 (DJ阿远版)'), ['dj'])
  assert.deepEqual(extractVersionTags('晴天 (Club Remix)'), ['remix'])
  assert.deepEqual(extractVersionTags('晴天 (伴奏)'), ['instrumental'])
  assert.deepEqual(extractVersionTags('晴天 (Instrumental)'), ['instrumental'])
})

test('duration parsing and ±5s compatibility window work deterministically', () => {
  assert.equal(parseDurationSec('04:29'), 269)
  assert.equal(parseDurationSec('1:02:03'), 3723)
  assert.equal(parseDurationSec('invalid'), null)
  assert.equal(parseDurationSec(null), null)

  assert.equal(isDurationCompatible(269, 274), true)
  assert.equal(isDurationCompatible(269, 275), false)
  assert.equal(isDurationCompatible(269, null), true)
  assert.equal(isDurationCompatible(null, 269), true)
  assert.equal(isDurationCompatible(null, null), true)
})

test('merges same song across platforms within ±5s and picks best lossless non-preview canonical', () => {
  const wyTrack = makeTrack({
    id: 'wy_1',
    name: '晴天',
    singer: '周杰伦',
    source: 'wy',
    interval: '04:29',
    qualitys: { '320k': { sizeStr: '10MB' }, '128k': { sizeStr: '4MB' } },
  })
  const txTrack = makeTrack({
    id: 'tx_1',
    name: '晴天 (完整版)',
    singer: '周杰伦',
    source: 'tx',
    interval: '04:31',
    qualitys: {
      flac24bit: { sizeStr: '68MB' },
      flac: { sizeStr: '32MB' },
      '320k': { sizeStr: '10MB' },
    },
  })
  const kgTrack = makeTrack({
    id: 'kg_1',
    name: '晴天',
    singer: '周杰伦',
    source: 'kg',
    interval: null, // Missing duration still compatible
    qualitys: { flac: { sizeStr: '30MB' } },
  })

  const groups = aggregateSearchResults([
    { source: 'wy', extensionId: 'online-metadata', list: [wyTrack] },
    { source: 'tx', extensionId: 'online-metadata', list: [txTrack] },
    { source: 'kg', extensionId: 'online-metadata', list: [kgTrack] },
  ])

  assert.equal(groups.length, 1)
  const [group] = groups
  assert.equal(group.canonical.id, 'tx_1')
  assert.equal(group.bestQuality, 'flac24bit')
  assert.deepEqual(group.platforms, ['tx', 'kg', 'wy'])
  assert.deepEqual(
    group.variants.map((v) => v.id),
    ['tx_1', 'kg_1', 'wy_1']
  )
  assert.equal(formatQualityBadge(group.bestQuality), 'Hi-Res')
  assert.equal(getPlatformShortLabel('tx'), 'QQ')
  assert.equal(getPlatformShortLabel('wy'), '网易')
})

test('does NOT wrongly merge Live, Acoustic, DJ, Remix, Instrumental, or out-of-window durations', () => {
  const studio = makeTrack({ id: 'wy_s', name: '晴天', singer: '周杰伦', source: 'wy', interval: '04:29' })
  const liveWy = makeTrack({ id: 'wy_l', name: '晴天 (Live)', singer: '周杰伦', source: 'wy', interval: '04:30' })
  const liveTx = makeTrack({ id: 'tx_l', name: '晴天 - 现场版', singer: '周杰伦', source: 'tx', interval: '04:32' })
  const acoustic = makeTrack({ id: 'tx_a', name: '晴天 (Acoustic)', singer: '周杰伦', source: 'tx', interval: '04:29' })
  const dj = makeTrack({ id: 'kg_d', name: '晴天 (DJ版)', singer: '周杰伦', source: 'kg', interval: '04:29' })
  const remix = makeTrack({ id: 'kw_r', name: '晴天 (Remix)', singer: '周杰伦', source: 'kw', interval: '04:29' })
  const inst = makeTrack({ id: 'mg_i', name: '晴天 (伴奏)', singer: '周杰伦', source: 'mg', interval: '04:29' })
  const longer = makeTrack({ id: 'tx_long', name: '晴天', singer: '周杰伦', source: 'tx', interval: '04:40' }) // +11s

  const groups = aggregateSearchResults([
    { source: 'wy', list: [studio, liveWy] },
    { source: 'tx', list: [liveTx, acoustic, longer] },
    { source: 'kg', list: [dj] },
    { source: 'kw', list: [remix] },
    { source: 'mg', list: [inst] },
  ])

  // studio, live(wy+tx merged), acoustic, dj, remix, inst, longer => 7 distinct groups
  assert.equal(groups.length, 7)

  const liveGroup = groups.find((g) => g.versionTags.includes('live'))
  assert.ok(liveGroup, 'Expected a merged live group')
  assert.equal(liveGroup.variants.length, 2)
  assert.deepEqual(liveGroup.platforms, ['wy', 'tx'])

  const studioGroups = groups.filter((g) => g.versionTags.length === 0)
  assert.equal(studioGroups.length, 2, 'Studio 04:29 and 04:40 must remain separate due to >5s gap')
})

test('prefers non-preview and more complete metadata when selecting canonical variant', () => {
  const previewFlac = makeTrack({
    id: 'wy_prev',
    name: '七里香',
    singer: '周杰伦',
    source: 'wy',
    interval: '04:59',
    isPreview: true,
    qualitys: { flac24bit: { sizeStr: '70MB' } },
  })
  const fullSparse = makeTrack({
    id: 'kg_sparse',
    name: '七里香',
    singer: '周杰伦',
    source: 'kg',
    interval: '04:59',
    albumName: '',
    picUrl: null,
    qualitys: { '320k': { sizeStr: '11MB' } },
  })
  const fullRich = makeTrack({
    id: 'tx_rich',
    name: '七里香',
    singer: '周杰伦',
    source: 'tx',
    interval: '04:59',
    albumName: '七里香',
    picUrl: 'https://example.com/qlx.jpg',
    year: 2004,
    qualitys: { '320k': { sizeStr: '11MB' }, '128k': { sizeStr: '4.5MB' } },
  })

  assert.equal(isLikelyPreviewTrack(previewFlac), true)
  assert.equal(isLikelyPreviewTrack(fullRich), false)

  const groups = aggregateSearchResults([
    { source: 'wy', list: [previewFlac] },
    { source: 'kg', list: [fullSparse] },
    { source: 'tx', list: [fullRich] },
  ])

  assert.equal(groups.length, 1)
  assert.equal(groups[0].canonical.id, 'tx_rich')
  assert.equal(groups[0].bestQuality, 'flac24bit')
  assert.deepEqual(
    groups[0].variants.map((v) => v.id),
    ['tx_rich', 'kg_sparse', 'wy_prev']
  )
})

test('preserves relevance ranking order with multi-platform consensus boost', () => {
  const onlyOneTop = makeTrack({ id: 'kw_only', name: '冷门单曲', singer: '歌手A', source: 'kw', interval: '03:30' })
  const consensusWy = makeTrack({ id: 'wy_hit', name: '稻香', singer: '周杰伦', source: 'wy', interval: '03:43' })
  const consensusTx = makeTrack({ id: 'tx_hit', name: '稻香', singer: '周杰伦', source: 'tx', interval: '03:43' })
  const consensusKg = makeTrack({ id: 'kg_hit', name: '稻香', singer: '周杰伦', source: 'kg', interval: '03:44' })
  const rank1Wy = makeTrack({ id: 'wy_r1', name: '夜曲', singer: '周杰伦', source: 'wy', interval: '03:46' })
  const rank1Tx = makeTrack({ id: 'tx_r1', name: '夜曲', singer: '周杰伦', source: 'tx', interval: '03:46' })
  const tailWy = makeTrack({ id: 'wy_tail', name: '尾曲', singer: '歌手B', source: 'wy', interval: '04:00' })

  const groups = aggregateSearchResults([
    { source: 'kw', list: [onlyOneTop] },
    { source: 'wy', list: [rank1Wy, consensusWy, tailWy] },
    { source: 'tx', list: [rank1Tx, consensusTx] },
    { source: 'kg', list: [consensusKg] },
  ])

  // 稻香 is on 3 platforms (ranks 1, 1, 0) -> highest RRF consensus
  // 夜曲 is on 2 platforms (ranks 0, 0) -> second
  // 冷门单曲 is rank 0 on 1 platform -> third
  // 尾曲 is rank 2 on 1 platform -> fourth
  assert.deepEqual(
    groups.map((g) => g.canonical.name),
    ['稻香', '夜曲', '冷门单曲', '尾曲']
  )
})

test('prevents non-transitive duration chaining and deduplicates duplicate track IDs', () => {
  const t1 = makeTrack({ id: 'wy_1', name: '晴天', singer: '周杰伦', source: 'wy', interval: '03:20' }) // 200s
  const t1Dup = makeTrack({ id: 'wy_1', name: '晴天', singer: '周杰伦', source: 'wy', interval: '03:20' })
  const t2 = makeTrack({ id: 'tx_2', name: '晴天', singer: '周杰伦', source: 'tx', interval: '03:24' }) // 204s
  const t3 = makeTrack({ id: 'kg_3', name: '晴天', singer: '周杰伦', source: 'kg', interval: '03:28' }) // 208s (>5s from 200s)

  const groups = aggregateTrackList([t1, t1Dup, t2, t3])
  assert.equal(groups.length, 2)
  assert.deepEqual(
    groups[0].variants.map((v) => v.id),
    ['wy_1', 'tx_2']
  )
  assert.deepEqual(
    groups[1].variants.map((v) => v.id),
    ['kg_3']
  )
})

test('quality ordering and file-meta fallback work as specified', () => {
  assert.ok(getQualityRank('master') > getQualityRank('dolby'))
  assert.ok(getQualityRank('dolby') > getQualityRank('flac24bit'))
  assert.ok(getQualityRank('flac24bit') > getQualityRank('flac'))
  assert.ok(getQualityRank('flac') > getQualityRank('wav'))
  assert.ok(getQualityRank('wav') > getQualityRank('320k'))
  assert.ok(getQualityRank('320k') > getQualityRank('192k'))
  assert.ok(getQualityRank('192k') > getQualityRank('128k'))

  const fallbackFlac = makeTrack({
    id: 'e2e_1',
    name: 'E2E Horizon Signal',
    singer: 'E2E Artist',
    source: 'e2e',
    qualitys: {},
    ext: 'flac',
    bitrateLabel: '24bit',
  })
  assert.equal(getTrackBestQuality(fallbackFlac), 'flac24bit')
})
