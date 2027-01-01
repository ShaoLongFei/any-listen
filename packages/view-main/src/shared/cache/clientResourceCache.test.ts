import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCacheKey,
  cacheRegistry,
  createClientResourceCache,
  matchesCacheKeyPrefix,
} from './clientResourceCache'
import { createDetailCacheController } from '../../modules/resource/detailCacheCore'
import {
  buildMusicSearchCacheKey,
  createMusicSearchCacheController,
} from '../../modules/resource/search/music/cacheCore'
import { createTipSearchCacheController, TIP_CACHE_MAX_ENTRIES, TIP_CACHE_TTL_MS } from '../../modules/resource/search/tipCore'

test('buildCacheKey produces collision-free deterministic tuple keys', () => {
  assert.notEqual(buildCacheKey(['a.b', 'c']), buildCacheKey(['a', 'b.c']))
  assert.notEqual(buildCacheKey(['a_b', 'c']), buildCacheKey(['a', 'b_c']))
  assert.notEqual(buildCacheKey(['a', 'b,s:"c"']), buildCacheKey(['a', 'b', 'c']))
  assert.notEqual(buildCacheKey([1]), buildCacheKey(['1']))
  assert.notEqual(buildCacheKey([null]), buildCacheKey([undefined]))
  assert.notEqual(buildCacheKey(['a', '']), buildCacheKey(['a']))

  assert.equal(buildCacheKey([{ b: 2, a: 1 }]), buildCacheKey([{ a: 1, b: 2 }]))
  assert.equal(buildCacheKey([-0]), buildCacheKey([0]))

  const keySrc1 = buildCacheKey(['ext1', 'src1', 'page', 1])
  const keySrc10 = buildCacheKey(['ext1', 'src10', 'page', 1])
  assert.equal(matchesCacheKeyPrefix(keySrc1, ['ext1', 'src1']), true)
  assert.equal(matchesCacheKeyPrefix(keySrc10, ['ext1', 'src1']), false)
  assert.equal(matchesCacheKeyPrefix(buildCacheKey(['ext1', 'src1']), ['ext1', 'src1']), true)
})

test('ClientResourceCache enforces LRU eviction and MRU promotion on get', () => {
  const cache = createClientResourceCache<string>(
    { name: 'test:lru', maxEntries: 3, ttlMs: 60_000 },
    { register: false }
  )

  cache.set('k1', 'v1')
  cache.set('k2', 'v2')
  cache.set('k3', 'v3')

  // Access k1 so k2 becomes the least recently used entry.
  assert.equal(cache.get('k1'), 'v1')
  // Peek k2 must NOT promote it.
  assert.equal(cache.peek('k2'), 'v2')

  cache.set('k4', 'v4')

  assert.equal(cache.has('k2'), false)
  assert.equal(cache.get('k1'), 'v1')
  assert.equal(cache.get('k3'), 'v3')
  assert.equal(cache.get('k4'), 'v4')
  assert.equal(cache.getStats().evictions, 1)
})

test('ClientResourceCache enforces TTL expiry and supports infinite TTL when ttlMs <= 0', () => {
  let clock = 1_000
  const cache = createClientResourceCache<string>(
    { name: 'test:ttl', maxEntries: 10, ttlMs: 5_000 },
    { now: () => clock, register: false }
  )

  cache.set('ephemeral', 'ok')
  clock += 4_999
  assert.equal(cache.get('ephemeral'), 'ok')
  clock += 1
  assert.equal(cache.has('ephemeral'), false)
  assert.equal(cache.get('ephemeral'), undefined)
  assert.equal(cache.getStats().expirations, 1)

  // Test pruneExpired
  cache.set('a', '1', 100)
  cache.set('b', '2', 1_000)
  clock += 200
  assert.equal(cache.pruneExpired(), 1)
  assert.equal(cache.has('a'), false)
  assert.equal(cache.has('b'), true)

  // Infinite TTL
  const endless = createClientResourceCache<number>(
    { name: 'test:infinite', maxEntries: 5, ttlMs: 0 },
    { now: () => clock, register: false }
  )
  endless.set('zero', 0)
  clock += 100_000_000
  assert.equal(endless.get('zero'), 0)
})

test('ClientResourceCache deduplicates in-flight fetches and never caches rejections', async () => {
  const cache = createClientResourceCache<string>(
    { name: 'test:inflight', maxEntries: 10, ttlMs: 60_000 },
    { register: false }
  )

  let calls = 0
  let resolveFetch!: (value: string) => void
  const p1 = cache.getOrFetch('same', () => {
    calls += 1
    return new Promise<string>((resolve) => {
      resolveFetch = resolve
    })
  })
  const p2 = cache.getOrFetch('same', () => {
    calls += 1
    return Promise.resolve('should-not-run')
  })

  assert.equal(calls, 1)
  assert.equal(cache.getStats().inFlight, 1)
  assert.equal(cache.getStats().dedupHits, 1)

  resolveFetch('resolved-value')
  const [v1, v2] = await Promise.all([p1, p2])
  assert.equal(v1, 'resolved-value')
  assert.equal(v2, 'resolved-value')
  assert.equal(cache.getStats().inFlight, 0)
  assert.equal(cache.get('same'), 'resolved-value')

  // Rejection must clean up inFlight and never populate cache
  let failAttempts = 0
  await assert.rejects(
    cache.getOrFetch('flaky', async () => {
      failAttempts += 1
      throw new Error('network failed')
    }),
    /network failed/
  )
  assert.equal(cache.has('flaky'), false)
  assert.equal(cache.getStats().inFlight, 0)

  const recovered = await cache.getOrFetch('flaky', async () => {
    failAttempts += 1
    return 'recovered'
  })
  assert.equal(recovered, 'recovered')
  assert.equal(failAttempts, 2)
})

test('clear or delete while in-flight prevents stale result from polluting cache', async () => {
  const cache = createClientResourceCache<string>(
    { name: 'test:cancel-inflight', maxEntries: 10, ttlMs: 60_000 },
    { register: false }
  )

  let resolveOld!: (value: string) => void
  const oldPromise = cache.getOrFetch('k', () => new Promise<string>((resolve) => { resolveOld = resolve }))
  cache.clear()
  resolveOld('stale')
  assert.equal(await oldPromise, 'stale')
  assert.equal(cache.has('k'), false)

  let resolveDeleted!: (value: string) => void
  const delPromise = cache.getOrFetch('k2', () => new Promise<string>((resolve) => { resolveDeleted = resolve }))
  cache.delete('k2')
  resolveDeleted('stale-2')
  assert.equal(await delPromise, 'stale-2')
  assert.equal(cache.has('k2'), false)
})

test('search/music cache distinguishes artist in tuple key and totals cache', async () => {
  const calls: Array<{ name: string; artist: string; page: number }> = []
  const controller = createMusicSearchCacheController<{
    list: Array<{ id: string }>
    total: number
    limit: number
    page: number
  }>(
    async ({ name, artist, page, limit }) => {
      calls.push({ name, artist, page })
      return {
        list: [{ id: `${name}:${artist}:${page}` }],
        total: artist === 'Jay' ? 100 : 25,
        limit,
        page,
      }
    },
    { register: false }
  )

  assert.notEqual(
    buildMusicSearchCacheKey('ext', 'wy', '晴天', 'Jay', 1, 20),
    buildMusicSearchCacheKey('ext', 'wy', '晴天', 'Other', 1, 20)
  )

  const empty = (page: number, limit: number) => ({ list: [], total: 0, limit, page })
  const resA = await controller.search('ext', 'wy', '晴天', 'Jay', 1, 20, empty).promise
  const resB = await controller.search('ext', 'wy', '晴天', 'Other', 1, 20, empty).promise
  const resACached = controller.search('ext', 'wy', '晴天', 'Jay', 1, 20, empty)

  assert.equal(calls.length, 2)
  assert.equal(resA.list[0].id, '晴天:Jay:1')
  assert.equal(resB.list[0].id, '晴天:Other:1')
  assert.equal(resACached.total, 100)
  assert.equal((await resACached.promise).list[0].id, '晴天:Jay:1')

  // Page 2 for artist 'Other' should see Other's total (25), NOT Jay's (100)
  const page2Other = controller.search('ext', 'wy', '晴天', 'Other', 2, 20, empty)
  assert.equal(page2Other.total, 25)
  await page2Other.promise

  controller.dispose()
})

test('tip search reset and resetAll cleanly evict without key queue leaks and enforce LRU + TTL', async () => {
  let clock = 10_000
  let fetchCount = 0
  const controller = createTipSearchCacheController(
    async ({ keyword }) => {
      fetchCount += 1
      return [`${keyword}-1`, `${keyword}-2`]
    },
    { now: () => clock, register: false }
  )

  // Seed, reset individually, and resetAll repeatedly — should never leak or corrupt eviction
  for (let i = 0; i < 30; i += 1) {
    await controller.getData('ext', 'wy', `pre-${i}`)
    controller.reset('ext', 'wy', `pre-${i}`)
  }
  controller.resetAll()
  assert.equal(controller.cache.size, 0)

  // Fill to exact capacity (50) — all 50 entries must remain cached (no premature eviction!)
  for (let i = 0; i < TIP_CACHE_MAX_ENTRIES; i += 1) {
    await controller.getData('ext', 'wy', `kw-${i}`)
  }
  assert.equal(controller.cache.size, TIP_CACHE_MAX_ENTRIES)
  const beforeHitCheck = fetchCount
  await controller.getData('ext', 'wy', 'kw-0')
  assert.equal(fetchCount, beforeHitCheck)

  // Adding 51st evicts least recently used (kw-1, since kw-0 was just promoted)
  await controller.getData('ext', 'wy', 'kw-overflow')
  assert.equal(controller.cache.size, TIP_CACHE_MAX_ENTRIES)
  assert.equal(controller.cache.has(buildCacheKey(['ext', 'wy', 'kw-1'])), false)
  assert.equal(controller.cache.has(buildCacheKey(['ext', 'wy', 'kw-0'])), true)

  // TTL expiry after 5 minutes
  clock += TIP_CACHE_TTL_MS
  assert.equal(controller.cache.has(buildCacheKey(['ext', 'wy', 'kw-0'])), false)

  controller.dispose()
})

test('detail/preview controller bounds page cache at 30, isolates preview from detail, and supports 1000-track FeaturedChart preview', async () => {
  let clock = 50_000
  const fetchedLimits: number[] = []
  const controller = createDetailCacheController<
    { id: string },
    { name: string },
    { list: Array<{ id: string }>; total: number; info: { name: string }; limit: number; page: number }
  >({
    namespace: 'test:topSongs',
    defaultFullPageLimit: 1000,
    defaultPreviewLimit: 3,
    fetchDetail: async ({ id, page, limit }) => {
      fetchedLimits.push(limit)
      const count = Math.min(limit, 1000)
      return {
        list: Array.from({ length: count }, (_, idx) => ({ id: `${id}:${page}:${idx}` })),
        total: 1000,
        info: { name: id },
        limit,
        page,
      }
    },
    createEmptyResult: (page, limit) => ({ list: [], total: 0, info: { name: '' }, limit, page }),
    cacheOptions: { now: () => clock, register: false },
  })

  // FeaturedChart calls previewChart(..., 1000) — must return all 1000 tracks and NOT pollute detailPageCache
  const featured = await controller.preview('ext', 'wy', 'chart-hot', 1000)
  assert.equal(featured.length, 1000)
  assert.equal(controller.previewCache.size, 1)
  assert.equal(controller.detailPageCache.size, 0)

  // Lightweight card preview uses limit = 3
  const light = await controller.preview('ext', 'wy', 'chart-other')
  assert.equal(light.length, 3)
  assert.equal(fetchedLimits.at(-1), 3)
  assert.equal(controller.detailPageCache.size, 0)

  // Filling detailPageCache past 30 entries caps at 30 via LRU
  for (let i = 0; i < 35; i += 1) {
    await controller.detail('ext', 'wy', `chart-${i}`, '', 1, 1000).promise
  }
  assert.equal(controller.detailPageCache.size, 30)

  // Opportunistic reuse: preview for already-cached detail page does NOT issue another fetch
  const fetchCountBefore = fetchedLimits.length
  const reused = await controller.preview('ext', 'wy', 'chart-34', 3)
  assert.equal(reused.length, 3)
  assert.equal(fetchedLimits.length, fetchCountBefore)

  // TTL expiry after 30 minutes
  clock += 30 * 60_000
  assert.equal(controller.detailPageCache.pruneExpired(), 30)

  controller.dispose()
})

test('cacheRegistry triggers clearOnRelease, clearOnLangChange, clearOnExtChange, and reports getStats', () => {
  const releaseOnly = createClientResourceCache<string>({
    name: 'test:reg:release',
    maxEntries: 10,
    ttlMs: 60_000,
    clearOnRelease: true,
    clearOnLangChange: false,
    clearOnExtChange: false,
  })
  const langSensitive = createClientResourceCache<string>({
    name: 'test:reg:lang',
    maxEntries: 10,
    ttlMs: 60_000,
    clearOnRelease: true,
    clearOnLangChange: true,
    clearOnExtChange: false,
  })
  const extSensitive = createClientResourceCache<string>({
    name: 'test:reg:ext',
    maxEntries: 10,
    ttlMs: 60_000,
    clearOnRelease: false,
    clearOnLangChange: false,
    clearOnExtChange: true,
  })

  try {
    releaseOnly.set('a', '1')
    langSensitive.set('b', '2')
    extSensitive.set('c', '3')

    const statsNames = cacheRegistry.getStats().map((s) => s.name)
    assert.ok(statsNames.includes('test:reg:release'))
    assert.ok(statsNames.includes('test:reg:lang'))
    assert.ok(statsNames.includes('test:reg:ext'))

    cacheRegistry.clearOnLangChange()
    assert.equal(releaseOnly.size, 1)
    assert.equal(langSensitive.size, 0)
    assert.equal(extSensitive.size, 1)

    langSensitive.set('b', '2')
    cacheRegistry.clearOnExtChange()
    assert.equal(releaseOnly.size, 1)
    assert.equal(langSensitive.size, 1)
    assert.equal(extSensitive.size, 0)

    extSensitive.set('c', '3')
    cacheRegistry.clearOnRelease()
    assert.equal(releaseOnly.size, 0)
    assert.equal(langSensitive.size, 0)
    assert.equal(extSensitive.size, 1)

    releaseOnly.set('a', '1')
    cacheRegistry.clearAll()
    assert.equal(releaseOnly.size, 0)
    assert.equal(extSensitive.size, 0)
  } finally {
    releaseOnly.dispose()
    langSensitive.dispose()
    extSensitive.dispose()
  }
})
