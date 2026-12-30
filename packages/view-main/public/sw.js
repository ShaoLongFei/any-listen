/* Any Listen Web PWA Service Worker
 *
 * Caching policy:
 * - Static app shell assets (versioned JS/CSS/WASM/fonts/icons): cache-first / stale-while-revalidate.
 * - Top-level HTML navigations: network-first with cached shell fallback for offline boot.
 * - STRICTLY BYPASSES /api/, /ws, /healthz, /metrics, Range requests, non-GET requests,
 *   cross-origin requests, audio/video media, and /sw.js itself so audio streaming,
 *   HTTP 206 seeking, downloads, and WebSocket IPC are NEVER intercepted or buffered.
 */
'use strict'

const CACHE_PREFIX = 'any-listen-shell-'
const CACHE_VERSION = 'any-listen-shell-v1'
const PRECACHE_URLS = ['./', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png']

const BYPASS_PREFIXES = ['/api', '/ws', '/healthz', '/metrics']
const MEDIA_EXT_RE = /\.(?:mp3|flac|wav|ogg|m4a|aac|opus|webm|mp4|m3u8|ts)$/i
const IMMUTABLE_ASSET_RE =
  /(?:^\/assets\/|[.-][a-zA-Z0-9_-]{8,}\.(?:js|mjs|css|wasm|woff2?|ttf|otf|svg|png|webp|jpg|jpeg|ico)$)/i
const STATIC_SHELL_EXT_RE = /\.(?:js|mjs|css|wasm|woff2?|ttf|otf|svg|png|webp|jpg|jpeg|ico|webmanifest|json)$/i

function hasRangeHeader(headers) {
  if (!headers) return false
  if (typeof headers.has === 'function') {
    return headers.has('range') || headers.has('Range')
  }
  if (typeof headers === 'object') {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'range' && headers[key] != null && headers[key] !== '') {
        return true
      }
    }
  }
  return false
}

function matchesBypassPrefix(pathname) {
  for (let i = 0; i < BYPASS_PREFIXES.length; i++) {
    const prefix = BYPASS_PREFIXES[i]
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      return true
    }
  }
  return false
}

function shouldBypassServiceWorker(request, currentOrigin) {
  if (!request) return true

  const method = (request.method || 'GET').toUpperCase()
  if (method !== 'GET') return true

  if (hasRangeHeader(request.headers)) return true

  const destination = request.destination || ''
  if (destination === 'audio' || destination === 'video') return true

  let parsedUrl
  try {
    const base = currentOrigin || (typeof self !== 'undefined' && self.location ? self.location.origin : 'http://localhost')
    parsedUrl = new URL(request.url, base)
  } catch {
    return true
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return true
  if (currentOrigin && parsedUrl.origin !== currentOrigin) return true

  const pathname = parsedUrl.pathname || '/'
  if (pathname === '/sw.js' || pathname.endsWith('/sw.js')) return true
  if (matchesBypassPrefix(pathname)) return true
  if (MEDIA_EXT_RE.test(pathname)) return true

  return false
}

function isCacheableResponse(response) {
  return Boolean(response && response.status === 200 && response.type === 'basic')
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE_VERSION)
  try {
    const response = await fetch(request)
    if (isCacheableResponse(response)) {
      void cache.put(request, response.clone())
    }
    return response
  } catch {
    const cachedExact = await cache.match(request)
    if (cachedExact) return cachedExact
    const cachedIndex = (await cache.match('./index.html')) || (await cache.match('./'))
    if (cachedIndex) return cachedIndex
    return new Response('Offline — Any Listen shell is unavailable.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

async function cacheFirstAsset(request) {
  const cache = await caches.open(CACHE_VERSION)
  const cached = await cache.match(request)
  if (cached) return cached

  const response = await fetch(request)
  if (isCacheableResponse(response)) {
    void cache.put(request, response.clone())
  }
  return response
}

async function staleWhileRevalidateAsset(request) {
  const cache = await caches.open(CACHE_VERSION)
  const cached = await cache.match(request)

  const networkPromise = fetch(request)
    .then((response) => {
      if (isCacheableResponse(response)) {
        void cache.put(request, response.clone())
      }
      return response
    })
    .catch(() => cached)

  return cached || networkPromise
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'no-cache' })
            if (isCacheableResponse(response)) {
              await cache.put(url, response)
            }
          } catch {
            // Optional precache miss should never block installation.
          }
        })
      )
    })
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await caches.keys()
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_VERSION)
          .map((name) => caches.delete(name))
      )
      await self.clients.claim()
    })()
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting()
  }
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const origin = self.location ? self.location.origin : ''
  if (shouldBypassServiceWorker(request, origin)) {
    return
  }

  let parsedUrl
  try {
    parsedUrl = new URL(request.url)
  } catch {
    return
  }

  const pathname = parsedUrl.pathname
  const isNavigation =
    request.mode === 'navigate' ||
    request.destination === 'document' ||
    pathname === '/' ||
    pathname.endsWith('.html')

  if (isNavigation) {
    event.respondWith(networkFirstNavigation(request))
    return
  }

  if (IMMUTABLE_ASSET_RE.test(pathname)) {
    event.respondWith(cacheFirstAsset(request))
    return
  }

  if (STATIC_SHELL_EXT_RE.test(pathname)) {
    event.respondWith(staleWhileRevalidateAsset(request))
  }
})
