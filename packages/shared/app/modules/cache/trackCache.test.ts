import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { SharedDownloadCache } from '../proxyServer/cache'
import { getMusicLyricWithFallback, hasSyncedLyric } from '../resources/lyricFallback'
import { prefetchTrackAssetsNow } from '../resources/trackPrefetch'
import { buildTrackBundleKey, TRACK_CACHE_TTL_MS, trackCacheStore, UnifiedTrackCacheStore } from './trackCacheStore'

const sampleTrack = (id = 'kw_100', source = 'kw'): AnyListen.Music.MusicInfoOnline => ({
  id,
  name: '晴天',
  singer: '周杰伦',
  interval: '04:29',
  meta: {
    source,
    musicId: id.split('_')[1] || id,
    albumName: '叶惠美',
    qualitys: {},
    createTime: 0,
    updateTime: 0,
    posTime: 0,
  },
})

test('UnifiedTrackCacheStore evicts expired 30-day bundles atomically across audio, cover, lyric, playUrl, and hot comments', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-track-cache-'))
  try {
    const removedLyrics: string[] = []
    const removedUrls: string[] = []
    let evictionDone: Promise<void> = Promise.resolve()
    const store = new UnifiedTrackCacheStore(TRACK_CACHE_TTL_MS)
    const audioCache = new SharedDownloadCache({
      dir: path.join(dir, 'shared'),
      indexPath: path.join(dir, 'audio-index.json'),
      onEvicted: (entries) => {
        evictionDone = store.onAudioEvicted(entries)
      },
    })
    await audioCache.recover()
    store.configure({
      indexPath: path.join(dir, 'track-bundles.json'),
      hooks: {
        removeRawLyrics: (ids) => { removedLyrics.push(...ids) },
        removeMusicUrls: (ids) => { removedUrls.push(...ids) },
        deleteAudioEntry: (k) => audioCache.deleteEntry(k),
        pruneExpiredAudio: (ttl, now) => audioCache.pruneExpired(ttl, now),
        listAudioEntries: () => audioCache.listEntries(),
      },
    })

    const track = sampleTrack('kw_101', 'kw')
    const oldTime = Date.now() - TRACK_CACHE_TTL_MS - 60_000
    const writer = await audioCache.beginWriter('req1.320k.aaa.mp3', 16, 1, {
      trackKey: buildTrackBundleKey(track),
      musicId: track.id,
      name: track.name,
      singer: track.singer,
      source: 'kw',
      quality: '320k',
      ext: 'mp3',
    })
    await audioCache.append(writer.entry, Buffer.alloc(16, 1))
    await audioCache.complete(writer.entry)
    audioCache.release(writer.entry)
    writer.entry.lastAccess = oldTime

    store.recordAudio(track, 'req1.320k.aaa.mp3', '320k', oldTime)
    store.recordPlayUrl(track, 'kw_101_320k', '320k', oldTime)
    store.recordCover(track, 'https://img.example.com/101.jpg', oldTime)
    store.recordLyric(track, oldTime)
    store.recordHotComments(track, { list: [{ id: 'c1', userName: 'A', text: 'Great' }], total: 1, limit: 20, page: 1 }, oldTime)

    await store.pruneExpired(Date.now())
    await evictionDone
    assert.equal(audioCache.entries.size, 0)
    assert.equal(store.getBundle(buildTrackBundleKey(track)), null)
    assert.deepEqual(removedLyrics, ['kw_101'])
    assert.deepEqual(removedUrls, ['kw_101_320k'])
    store.stopTimers()
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('SharedDownloadCache 10 GiB (or custom quota) LRU eviction cascades atomically into UnifiedTrackCacheStore', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-track-lru-'))
  try {
    const removedLyrics: string[] = []
    const removedUrls: string[] = []
    let evictionDone: Promise<void> = Promise.resolve()
    const store = new UnifiedTrackCacheStore()
    const audioCache = new SharedDownloadCache({
      dir: path.join(dir, 'shared'),
      quotaBytes: 64,
      onEvicted: (entries) => {
        evictionDone = store.onAudioEvicted(entries)
      },
    })
    await audioCache.recover()
    store.configure({
      hooks: {
        removeRawLyrics: (ids) => { removedLyrics.push(...ids) },
        removeMusicUrls: (ids) => { removedUrls.push(...ids) },
        deleteAudioEntry: (k) => audioCache.deleteEntry(k),
        listAudioEntries: () => audioCache.listEntries(),
      },
    })

    const track1 = sampleTrack('kw_201', 'kw')
    const w1 = await audioCache.beginWriter('req201.320k.a.mp3', 40, 1, {
      trackKey: buildTrackBundleKey(track1),
      musicId: track1.id,
      name: track1.name,
      source: 'kw',
      quality: '320k',
    })
    await audioCache.append(w1.entry, Buffer.alloc(40, 2))
    await audioCache.complete(w1.entry)
    audioCache.release(w1.entry)
    store.recordAudio(track1, 'req201.320k.a.mp3', '320k')
    store.recordPlayUrl(track1, 'kw_201_320k', '320k')
    store.recordLyric(track1)
    store.recordHotComments(track1, { list: [{ id: 'c201', userName: 'B', text: 'Classic' }], total: 1, limit: 20, page: 1 })

    const track2 = sampleTrack('wy_202', 'wy')
    const w2 = await audioCache.beginWriter('req202.320k.b.mp3', 40, 1, {
      trackKey: buildTrackBundleKey(track2),
      musicId: track2.id,
      name: track2.name,
      source: 'wy',
      quality: '320k',
    })
    await audioCache.append(w2.entry, Buffer.alloc(40, 3))
    await audioCache.complete(w2.entry)
    audioCache.release(w2.entry)
    await evictionDone

    assert.equal(audioCache.entries.has('req201.320k.a.mp3'), false)
    assert.equal(store.getBundle(buildTrackBundleKey(track1)), null)
    assert.deepEqual(removedLyrics, ['kw_201'])
    assert.deepEqual(removedUrls, ['kw_201_320k'])
    store.stopTimers()
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('getMusicLyricWithFallback falls back to another platform when primary lacks synced timestamps', async () => {
  const track = sampleTrack('kg_300', 'kg')
  const altTrack = sampleTrack('wy_300', 'wy')

  const result = await getMusicLyricWithFallback(
    track,
    async (t) => {
      if (t.meta.source === 'kg') {
        return { name: t.name, singer: t.singer, interval: t.interval, lyric: '纯文本没有时间轴的歌词' }
      }
      return { name: t.name, singer: t.singer, interval: t.interval, lyric: '[00:01.00]故事的小黄花\n[00:05.20]从出生那年就飘着' }
    },
    async (_t, handler) => handler(altTrack)
  )

  assert.equal(hasSyncedLyric(result.lyric), true)
  assert.ok(result.lyric.includes('故事的小黄花'))
})

test('prefetchTrackAssetsNow populates cover, synced lyric, and hot comments into unified trackCacheStore', async () => {
  const track = sampleTrack('tx_400', 'tx')
  let savedLyric = ''

  await prefetchTrackAssetsNow(track, {
    fetchCover: async () => 'https://cover.example.com/400.jpg',
    hasCachedLyric: async () => false,
    fetchLyric: async () => ({ name: track.name, singer: track.singer, interval: track.interval, lyric: '[00:00.00]晴天' }),
    saveLyric: async (_t, lrc) => { savedLyric = lrc.lyric },
    fetchHotComments: async () => ({
      list: [{ id: 'hc1', userName: '编辑部', text: '前奏一响就是整个青春', likedCount: 520 }],
      total: 1,
      limit: 50,
      page: 1,
    }),
  })

  assert.equal(savedLyric, '[00:00.00]晴天')
  assert.equal(trackCacheStore.getCoverUrl(track), 'https://cover.example.com/400.jpg')
  const hot = trackCacheStore.getHotComments(track)
  assert.equal(hot?.list.length, 1)
  assert.equal(hot?.list[0].likedCount, 520)
  const detail = await trackCacheStore.buildUnifiedDetail({
    totalSize: 0,
    quotaBytes: 10 * 1024 * 1024 * 1024,
    audioSize: 0,
    audioCount: 0,
    legacySize: 0,
    legacyCount: 0,
    items: [],
  })
  const row = detail.items.find((item) => item.trackKey === 'tx:400')
  assert.ok(row)
  assert.equal(row.hasCover, true)
  assert.equal(row.hasLyric, true)
  assert.equal(row.hasComments, true)
  assert.equal(row.commentCount, 1)
  await trackCacheStore.clearAll()
})
