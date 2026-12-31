import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveMusicPicWithDeps } from './musicPic'

const makeTrack = (
  overrides: {
    id?: string
    name?: string
    singer?: string
    interval?: string | null
    meta?: Partial<AnyListen.Music.MusicInfoMeta_online>
  } = {}
): AnyListen.Music.MusicInfoOnline => ({
  id: overrides.id ?? 'tx_1',
  name: overrides.name ?? '山水之间',
  singer: overrides.singer ?? '许嵩',
  interval: overrides.interval ?? '04:36',
  meta: {
    source: 'tx',
    musicId: '1',
    albumName: '不如吃茶去',
    picUrl: null,
    createTime: 0,
    updateTime: 0,
    posTime: 0,
    ...(overrides.meta ?? {}),
  },
})

test('resolveMusicPicWithDeps skips known broken QQ empty-mid URL and falls back to cross-platform cover', async () => {
  const brokenQq = 'https://y.gtimg.cn/music/photo_new/T001R500x500M000.jpg'
  const wyCover = 'https://p1.music.126.net/good-cover/12345.jpg'
  const probed: string[] = []

  const track = makeTrack({
    meta: {
      source: 'tx',
      musicId: '1',
      albumName: '不如吃茶去',
      picUrl: brokenQq,
    },
  })

  const result = await resolveMusicPicWithDeps(
    { musicInfo: track },
    {
      fetchPrimaryPic: async () => brokenQq,
      findAlternativesParallel: async (_music, onMatch) => {
        onMatch(
          makeTrack({
            id: 'wy_99',
            meta: {
              source: 'wy',
              musicId: '99',
              albumName: '不如吃茶去',
              picUrl: wyCover,
            },
          })
        )
      },
      probeCoverUrl: async (url) => {
        probed.push(url)
        return url === wyCover
      },
    }
  )

  assert.equal(result, wyCover)
  assert.ok(!probed.includes(brokenQq), 'known broken QQ URL must be filtered before probing')
})

test('resolveMusicPicWithDeps excludes old broken URL on isRefresh and races alternative platforms', async () => {
  const staleUrl = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001dead.jpg'
  const fastAltUrl = 'https://p2.music.126.net/fast/cover.jpg'
  const slowAltUrl = 'https://imge.kugou.com/stdmusic/500/slow.jpg'

  const track = makeTrack({
    meta: {
      source: 'tx',
      musicId: '1',
      albumName: '不如吃茶去',
      picUrl: staleUrl,
    },
  })

  const result = await resolveMusicPicWithDeps(
    { musicInfo: track, isRefresh: true },
    {
      // Primary platform stubbornly returns the same dead URL on refresh
      fetchPrimaryPic: async () => staleUrl,
      findAlternativesParallel: async (_music, onMatch, options) => {
        await Promise.all([
          new Promise<void>((resolve) => {
            setTimeout(() => {
              if (!options?.signal?.aborted) {
                onMatch(
                  makeTrack({
                    id: 'wy_fast',
                    meta: { source: 'wy', musicId: 'f1', albumName: '', picUrl: fastAltUrl },
                  })
                )
              }
              resolve()
            }, 10)
          }),
          new Promise<void>((resolve) => {
            setTimeout(() => {
              if (!options?.signal?.aborted) {
                onMatch(
                  makeTrack({
                    id: 'kg_slow',
                    meta: { source: 'kg', musicId: 's1', albumName: '', picUrl: slowAltUrl },
                  })
                )
              }
              resolve()
            }, 150)
          }),
        ])
      },
      probeCoverUrl: async (url) => {
        if (url.includes('001dead')) return false
        return url === fastAltUrl || url === slowAltUrl
      },
    }
  )

  assert.equal(result, fastAltUrl)
})

test('resolveMusicPicWithDeps falls back to smaller CDN variant when 500x500 returns 404', async () => {
  const qq500 = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001only300.jpg'
  const qq300 = 'https://y.gtimg.cn/music/photo_new/T002R300x300M000001only300.jpg'

  const track = makeTrack({
    meta: {
      source: 'tx',
      musicId: '2',
      albumName: 'Old Album',
      picUrl: qq500,
    },
  })

  const result = await resolveMusicPicWithDeps(
    { musicInfo: track },
    {
      fetchPrimaryPic: async () => null,
      findAlternativesParallel: async () => {},
      probeCoverUrl: async (url) => url === qq300,
    }
  )

  assert.equal(result, qq300)
})
