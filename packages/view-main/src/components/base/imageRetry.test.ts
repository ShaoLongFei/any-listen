import assert from 'node:assert/strict'
import test from 'node:test'

import { buildImageAttempts } from './imageRetry'

const fakeBuildUrl = (url: string, enableProxy: boolean, _host: string) => {
  if (!enableProxy) return url
  if (!/^https?:\/\//i.test(url)) return url
  return `https://app.example.com/api/p_url/${encodeURIComponent(url)}`
}

test('buildImageAttempts returns empty array for null or known broken QQ URL', () => {
  assert.deepEqual(
    buildImageAttempts('https://y.gtimg.cn/music/photo_new/T001R500x500M000.jpg', [], {
      enableProxy: true,
      proxyServerHost: 'https://app.example.com',
      isWeb: true,
      buildUrlFn: fakeBuildUrl,
    }),
    []
  )
})

test('buildImageAttempts prioritizes fallback sources, adds direct-load toggle on Web, and appends delayed proxy retries', () => {
  const attempts = buildImageAttempts(
    'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
    ['https://p1.music.126.net/alt/cover.jpg'],
    {
      enableProxy: true,
      proxyServerHost: 'https://app.example.com',
      isWeb: true,
      buildUrlFn: fakeBuildUrl,
      pageProtocol: 'https:',
    }
  )

  // First two immediate attempts are primary + fallback source via proxy
  assert.equal(attempts[0].delayMs, 0)
  assert.ok(attempts[0].url.includes('/p_url/') && attempts[0].url.includes('T002R500x500M000001abc'))
  assert.equal(attempts[1].delayMs, 0)
  assert.ok(attempts[1].url.includes('/p_url/') && attempts[1].url.includes('p1.music.126.net'))

  // Direct HTTPS fallback is included when proxy is enabled
  assert.ok(attempts.some((a) => a.url === 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg' && a.delayMs === 0))

  // Delayed retries use proxy cache-bust parameter without mutating upstream signed URL
  const delayed = attempts.filter((a) => a.delayMs > 0)
  assert.equal(delayed.length, 2)
  assert.ok(delayed[0].url.endsWith('?_r=1'))
  assert.ok(delayed[1].url.endsWith('?_r=2'))
})

test('buildImageAttempts adds proxy fallback when direct load is preferred on Web', () => {
  const attempts = buildImageAttempts('https://p1.music.126.net/a/b.jpg', [], {
    enableProxy: false,
    proxyServerHost: 'https://app.example.com',
    isWeb: true,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'https:',
  })

  assert.equal(attempts[0].url, 'https://p1.music.126.net/a/b.jpg')
  assert.ok(attempts.some((a) => a.url.includes('/p_url/') && a.delayMs === 0))
})

test('buildImageAttempts preserves local/relative asset URLs without adding remote retries', () => {
  const attempts = buildImageAttempts('/api/dl_asset/cover/abc123', [], {
    enableProxy: true,
    proxyServerHost: 'https://app.example.com',
    isWeb: true,
    buildUrlFn: fakeBuildUrl,
  })

  assert.deepEqual(attempts, [{ url: '/api/dl_asset/cover/abc123', delayMs: 0 }])
})

test('buildImageAttempts routes remote http:// covers through Web proxy even on http:// origins to satisfy strict CSP', () => {
  const directDisabled = buildImageAttempts('http://legacy-cdn.example.net/cover.jpg', [], {
    enableProxy: false,
    proxyServerHost: 'http://192.168.1.10:9500',
    isWeb: true,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'http:',
  })

  assert.ok(directDisabled.length >= 1)
  assert.ok(
    directDisabled.every((a) => a.url.includes('/p_url/')),
    'Web must never attempt CSP-blocked direct http:// remote images even on http:// origins'
  )

  const proxyEnabled = buildImageAttempts('http://legacy-cdn.example.net/cover.jpg', [], {
    enableProxy: true,
    proxyServerHost: 'http://192.168.1.10:9500',
    isWeb: true,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'http:',
  })

  assert.ok(
    proxyEnabled.every((a) => a.url.includes('/p_url/')),
    'Web Pass 2 must not emit direct http:// fallback when CSP only allows https: remote images'
  )

  // Desktop (non-Web) still permits direct http:// loads
  const desktop = buildImageAttempts('http://legacy-cdn.example.net/cover.jpg', [], {
    enableProxy: false,
    proxyServerHost: 'http://127.0.0.1:19500',
    isWeb: false,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'file:',
  })
  assert.equal(desktop[0].url, 'http://legacy-cdn.example.net/cover.jpg')
})
