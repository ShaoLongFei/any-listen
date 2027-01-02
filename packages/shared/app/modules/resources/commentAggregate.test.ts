import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchAggregatedHotComments, mergePlatformHotComments } from './commentAggregate'

const makeTrack = (source = 'kg', id = 'kg_1'): Koda.Music.MusicInfoOnline => ({
  id,
  name: '晴天',
  singer: '周杰伦',
  interval: '04:29',
  meta: {
    source,
    musicId: '1001',
    albumName: '叶惠美',
    qualitys: {},
    createTime: 0,
    updateTime: 0,
    posTime: 0,
  },
})

const makeComment = (id: string, text: string, likedCount: number, time = 1000): Koda.Resource.MusicCommentItem => ({
  id,
  userName: `User_${id}`,
  text,
  likedCount,
  time,
})

test('mergePlatformHotComments caps each platform at top 20 and returns global top 50 sorted by likedCount desc', () => {
  const wyList = Array.from({ length: 25 }, (_, i) =>
    // Put a huge-like comment at index 21 (beyond per-platform top 20) to verify per-platform cap
    makeComment(`w${i}`, `网易热评 ${i}`, i === 21 ? 999999 : 8000 - i * 100)
  )
  const txList = Array.from({ length: 22 }, (_, i) => makeComment(`t${i}`, `QQ热评 ${i}`, 7800 - i * 120))
  const kgList = Array.from({ length: 22 }, (_, i) => makeComment(`k${i}`, `酷狗热评 ${i}`, 7600 - i * 110))

  const merged = mergePlatformHotComments(
    [
      { source: 'wy', list: wyList },
      { source: 'tx', list: txList },
      { source: 'kg', list: kgList },
    ],
    { perPlatformLimit: 20, maxTotal: 50, primarySource: 'kg' }
  )

  assert.equal(merged.length, 50)
  // Item at index 21 (999999 likes) must NOT appear because each platform is capped at top 20
  assert.ok(merged.every((c) => c.likedCount !== 999999))
  // Strictly sorted by likedCount descending
  for (let i = 1; i < merged.length; i++) {
    assert.ok((merged[i - 1].likedCount ?? 0) >= (merged[i].likedCount ?? 0))
  }
  // Contains mixed comments from all 3 platforms
  const sourcesPresent = new Set(merged.map((c) => c.id.split(':')[0]))
  assert.deepEqual(sourcesPresent, new Set(['wy', 'tx', 'kg']))
  assert.equal(merged[0].id, 'wy:w0')
  assert.equal(merged[0].likedCount, 8000)
})

test('mergePlatformHotComments deduplicates identical text across platforms keeping higher likedCount and prefixes IDs', () => {
  const merged = mergePlatformHotComments(
    [
      {
        source: 'kg',
        list: [
          makeComment('100', '前奏一响   就是青春', 300),
          makeComment('101', '酷狗独有评论', 1200),
        ],
      },
      {
        source: 'wy',
        list: [
          makeComment('100', '前奏一响 就是青春', 8500),
          makeComment('101', '网易独有评论', 4000),
        ],
      },
    ],
    { primarySource: 'kg' }
  )

  assert.equal(merged.length, 3)
  assert.equal(merged[0].id, 'wy:100')
  assert.equal(merged[0].likedCount, 8500)
  assert.equal(merged[1].id, 'wy:101')
  assert.equal(merged[2].id, 'kg:101')
})

test('fetchAggregatedHotComments queries native platform directly, matches other platforms in parallel, and tolerates failures/timeouts', async () => {
  const track = makeTrack('kg', 'kg_1')
  const searchedPlatforms: string[] = []
  const fetchedLimits: Record<string, number> = {}

  const result = await fetchAggregatedHotComments(track, {
    sources: [
      { extensionId: 'online-metadata', id: 'kg' },
      { extensionId: 'online-metadata', id: 'wy' },
      { extensionId: 'online-metadata', id: 'tx' },
      { extensionId: 'online-metadata', id: 'kw' },
      { extensionId: 'online-metadata', id: 'mg' },
    ],
    findOnPlatform: async (platform) => {
      searchedPlatforms.push(platform.id)
      if (platform.id === 'kw') throw new Error('network error')
      if (platform.id === 'mg') {
        await new Promise((r) => setTimeout(r, 200))
        return makeTrack('mg', 'mg_1')
      }
      return makeTrack(platform.id, `${platform.id}_1`)
    },
    fetchPlatformHotComments: async (platform, _target, limit) => {
      fetchedLimits[platform.id] = limit
      if (platform.id === 'kg') return [makeComment('1', '酷狗热评', 500)]
      if (platform.id === 'wy') return [makeComment('1', '网易云高赞热评', 12000)]
      if (platform.id === 'tx') return [makeComment('1', 'QQ音乐热评', 3400)]
      return [makeComment('1', '超时平台', 99999)]
    },
    timeoutMs: 60,
  })

  // Native platform 'kg' should NOT trigger cross-platform search
  assert.ok(!searchedPlatforms.includes('kg'))
  assert.ok(searchedPlatforms.includes('wy'))
  assert.ok(searchedPlatforms.includes('tx'))
  assert.equal(fetchedLimits.kg, 20)
  assert.equal(fetchedLimits.wy, 20)
  assert.equal(fetchedLimits.tx, 20)

  // Should contain wy, tx, kg sorted by likedCount descending (kw failed, mg timed out)
  assert.equal(result.list.length, 3)
  assert.equal(result.list[0].id, 'wy:1')
  assert.equal(result.list[0].likedCount, 12000)
  assert.equal(result.list[1].id, 'tx:1')
  assert.equal(result.list[2].id, 'kg:1')
  assert.equal(result.limit, 50)
  assert.equal(result.page, 1)
})

test('fetchAggregatedHotComments throws when all platforms fail or timeout so empty lists are not cached as valid', async () => {
  const track = makeTrack('wy', 'wy_99')

  await assert.rejects(
    () =>
      fetchAggregatedHotComments(track, {
        sources: [
          { extensionId: 'online-metadata', id: 'wy' },
          { extensionId: 'online-metadata', id: 'tx' },
        ],
        findOnPlatform: async () => {
          throw new Error('offline')
        },
        fetchPlatformHotComments: async () => {
          throw new Error('offline')
        },
      }),
    /Failed to fetch hot comments/
  )
})

test('fetchAggregatedHotComments throws when native platform rejects and cross-platform findOnPlatform swallows errors as null', async () => {
  const track = makeTrack('wy', 'wy_100')

  await assert.rejects(
    () =>
      fetchAggregatedHotComments(track, {
        sources: [
          { extensionId: 'online-metadata', id: 'wy' },
          { extensionId: 'online-metadata', id: 'tx' },
          { extensionId: 'online-metadata', id: 'kg' },
        ],
        findOnPlatform: async () => null,
        fetchPlatformHotComments: async () => {
          throw new Error('network down')
        },
      }),
    /Failed to fetch hot comments/
  )
})

test('fetchAggregatedHotComments resolves to empty list when platforms genuinely succeed with zero comments', async () => {
  const track = makeTrack('wy', 'wy_101')

  const result = await fetchAggregatedHotComments(track, {
    sources: [
      { extensionId: 'online-metadata', id: 'wy' },
      { extensionId: 'online-metadata', id: 'tx' },
    ],
    findOnPlatform: async (platform) => makeTrack(platform.id, `${platform.id}_101`),
    fetchPlatformHotComments: async () => [],
  })

  assert.deepEqual(result, {
    list: [],
    total: 0,
    limit: 50,
    page: 1,
  })
})
