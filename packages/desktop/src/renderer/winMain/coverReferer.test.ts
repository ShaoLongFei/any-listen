import assert from 'node:assert/strict'
import test from 'node:test'

import { applyDesktopCoverRefererHeaders } from './coverReferer'

test('applyDesktopCoverRefererHeaders injects CDN Referer for known cover hosts on image requests', () => {
  const bili = applyDesktopCoverRefererHeaders({
    url: 'https://i0.hdslb.com/bfs/archive/abc.jpg@500w_500h',
    resourceType: 'image',
    requestHeaders: { Accept: 'image/*', referer: 'http://localhost:9200/' },
  })
  assert.deepEqual(bili, {
    Accept: 'image/*',
    Referer: 'https://www.bilibili.com/',
  })

  const qq = applyDesktopCoverRefererHeaders({
    url: 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
    resourceType: 'image',
    requestHeaders: {},
  })
  assert.deepEqual(qq, {
    Referer: 'https://y.qq.com/',
  })
})

test('applyDesktopCoverRefererHeaders ignores non-image requests and unknown hosts', () => {
  assert.equal(
    applyDesktopCoverRefererHeaders({
      url: 'https://i0.hdslb.com/bfs/archive/abc.jpg',
      resourceType: 'xhr',
      requestHeaders: {},
    }),
    null
  )

  assert.equal(
    applyDesktopCoverRefererHeaders({
      url: 'https://cdn.unknown-host.example/cover.jpg',
      resourceType: 'image',
      requestHeaders: {},
    }),
    null
  )
})
