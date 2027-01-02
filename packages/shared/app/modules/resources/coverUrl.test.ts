import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCoverUrlVariants,
  collectCandidateCoverUrls,
  getCoverCdnHeaders,
  isKnownInvalidCoverUrl,
  normalizeCoverUrl,
} from '@koda/common/coverUrl'

test('isKnownInvalidCoverUrl filters empty, placeholder, and known broken CDN URLs', () => {
  const invalidUrls = [
    null,
    undefined,
    '',
    '   ',
    'no_pic',
    'nopic',
    'undefined',
    'null',
    'https://y.gtimg.cn/music/photo_new/T001R500x500M000.jpg',
    'https://y.gtimg.cn/music/photo_new/T002R500x500M0000.jpg',
    'https://y.gtimg.cn/music/photo_new/T002R300x300M000.jpg?max_age=2592000',
    'http://imge.kugou.com/stdmusic/400/',
    'https://img4.kuwo.cn/star/albumcover/500/',
    'https://cdn.example.com/covers/undefined/cover.jpg',
    'https://cdn.example.com/covers/null.jpg',
    'https://cdn.example.com/no_pic.png',
    'javascript:alert(1)',
    'not-a-url',
  ]

  for (const url of invalidUrls) {
    assert.equal(isKnownInvalidCoverUrl(url), true, `expected invalid: ${String(url)}`)
  }

  const validUrls = [
    'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc123.jpg',
    'https://p1.music.126.net/abc123/456789.jpg',
    'http://imge.kugou.com/stdmusic/{size}/20230101/20230101120000123456.jpg',
    '//p2.music.126.net/xyz/123.jpg',
    '/api/dl_asset/cover/abc123',
    'data:image/png;base64,iVBORw0KGgo=',
    'blob:https://any-listen.example/123',
  ]

  for (const url of validUrls) {
    assert.equal(isKnownInvalidCoverUrl(url), false, `expected valid: ${url}`)
  }
})

test('normalizeCoverUrl replaces {size}, upgrades known CDN http to https, and preserves local paths', () => {
  assert.equal(
    normalizeCoverUrl('http://imge.kugou.com/stdmusic/{size}/20230101/test.jpg'),
    'https://imge.kugou.com/stdmusic/500/20230101/test.jpg'
  )
  assert.equal(
    normalizeCoverUrl('http://imge.kugou.com/stdmusic/%7Bsize%7D/20230101/test.jpg', { size: 400 }),
    'https://imge.kugou.com/stdmusic/400/20230101/test.jpg'
  )
  assert.equal(normalizeCoverUrl('//p1.music.126.net/a/b.jpg'), 'https://p1.music.126.net/a/b.jpg')
  assert.equal(normalizeCoverUrl('http://p1.music.126.net/a/b.jpg'), 'https://p1.music.126.net/a/b.jpg')
  assert.equal(normalizeCoverUrl('/api/dl_asset/cover/key1'), '/api/dl_asset/cover/key1')
  assert.equal(normalizeCoverUrl('https://y.gtimg.cn/music/photo_new/T002R500x500M000.jpg'), null)
})

test('buildCoverUrlVariants generates size/query/scheme fallback variants per CDN', () => {
  const qqVariants = buildCoverUrlVariants('http://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg')
  assert.deepEqual(qqVariants, [
    'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
    'https://y.gtimg.cn/music/photo_new/T002R300x300M000001abc.jpg',
    'https://y.gtimg.cn/music/photo_new/T002R150x150M000001abc.jpg',
    'http://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
  ])

  const kgVariants = buildCoverUrlVariants('http://imge.kugou.com/stdmusic/{size}/2023/cover.jpg')
  assert.deepEqual(kgVariants, [
    'https://imge.kugou.com/stdmusic/500/2023/cover.jpg',
    'https://imge.kugou.com/stdmusic/400/2023/cover.jpg',
    'https://imge.kugou.com/stdmusic/240/2023/cover.jpg',
    'https://imge.kugou.com/stdmusic/150/2023/cover.jpg',
    'https://imge.kugou.com/stdmusic/2023/cover.jpg',
    'http://imge.kugou.com/stdmusic/500/2023/cover.jpg',
  ])

  const wyVariants = buildCoverUrlVariants('https://p1.music.126.net/abc/123.jpg?param=400y400')
  assert.deepEqual(wyVariants, [
    'https://p1.music.126.net/abc/123.jpg?param=400y400',
    'https://p1.music.126.net/abc/123.jpg',
  ])
})

test('collectCandidateCoverUrls prioritizes primary URLs across fallback sources before degraded variants', () => {
  const candidates = collectCandidateCoverUrls(
    'https://y.gtimg.cn/music/photo_new/T002R500x500M000.jpg', // invalid primary is skipped
    [
      'https://y.gtimg.cn/music/photo_new/T002R500x500M000001valid.jpg',
      'https://p1.music.126.net/abc/123.jpg?param=400y400',
      'https://y.gtimg.cn/music/photo_new/T002R500x500M000001valid.jpg', // duplicate
    ]
  )

  assert.equal(candidates[0], 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001valid.jpg')
  assert.equal(candidates[1], 'https://p1.music.126.net/abc/123.jpg?param=400y400')
  assert.ok(candidates.includes('https://y.gtimg.cn/music/photo_new/T002R300x300M000001valid.jpg'))
  assert.ok(candidates.includes('https://p1.music.126.net/abc/123.jpg'))
  assert.equal(new Set(candidates).size, candidates.length)
})

test('getCoverCdnHeaders injects expected anti-hotlink Referer per music CDN', () => {
  assert.equal(getCoverCdnHeaders('https://p1.music.126.net/a.jpg').Referer, 'https://music.163.com/')
  assert.equal(getCoverCdnHeaders('https://y.gtimg.cn/music/photo_new/a.jpg').Referer, 'https://y.qq.com/')
  assert.equal(getCoverCdnHeaders('https://imge.kugou.com/stdmusic/400/a.jpg').Referer, 'https://www.kugou.com/')
  assert.equal(getCoverCdnHeaders('https://img4.kuwo.cn/star/albumcover/500/a.jpg').Referer, 'https://www.kuwo.cn/')
  assert.equal(getCoverCdnHeaders('https://d.musicapp.migu.cn/a.jpg').Referer, 'https://music.migu.cn/')
  assert.equal(getCoverCdnHeaders('https://example.com/a.jpg').Referer, undefined)
  assert.ok(getCoverCdnHeaders('https://example.com/a.jpg')['User-Agent']?.includes('Mozilla/5.0'))
})
