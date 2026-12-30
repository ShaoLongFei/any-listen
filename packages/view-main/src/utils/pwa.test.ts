import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { isWebPwaRuntime, shouldBypassServiceWorker } from './pwa'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const swFilePath = path.resolve(__dirname, '../../public/sw.js')

const ORIGIN = 'http://127.0.0.1:9500'

test('shouldBypassServiceWorker strictly bypasses /api/p_static/, Range headers, /ws, /healthz, /metrics, and media while allowing static shell assets', () => {
  const mustBypass = [
    { url: `${ORIGIN}/api/p_static/track-123.mp3`, method: 'GET' },
    { url: `${ORIGIN}/api/p_url/https%3A%2F%2Fcdn.example.com%2Fsong.mp3`, method: 'GET' },
    { url: `${ORIGIN}/api/ipc/hello`, method: 'GET' },
    { url: `${ORIGIN}/ws`, method: 'GET' },
    { url: `${ORIGIN}/ws/ipc`, method: 'GET' },
    { url: `${ORIGIN}/healthz`, method: 'GET' },
    { url: `${ORIGIN}/metrics`, method: 'GET' },
    { url: `${ORIGIN}/assets/app.js`, method: 'GET', headers: { Range: 'bytes=0-1023' } },
    { url: `${ORIGIN}/assets/chunk.bin`, method: 'GET', headers: new Headers({ range: 'bytes=500-' }) },
    { url: `${ORIGIN}/assets/app.js`, method: 'POST' },
    { url: `${ORIGIN}/sw.js`, method: 'GET' },
    { url: `${ORIGIN}/audio/sample.mp3`, method: 'GET' },
    { url: `${ORIGIN}/stream/track`, method: 'GET', destination: 'audio' },
    { url: 'https://cdn.external.example/cover.jpg', method: 'GET' },
    { url: 'blob:http://127.0.0.1:9500/abc-123', method: 'GET' },
  ]

  for (const req of mustBypass) {
    assert.equal(
      shouldBypassServiceWorker(req, ORIGIN),
      true,
      `expected SW to bypass ${req.method ?? 'GET'} ${req.url}`
    )
  }

  const mustAllow = [
    { url: `${ORIGIN}/assets/app.js`, method: 'GET' },
    { url: `${ORIGIN}/index-Ab12Cd34.js`, method: 'GET' },
    { url: `${ORIGIN}/view-main.ipc.9a8b7c6d.js`, method: 'GET' },
    { url: `${ORIGIN}/assets/style-1234abcd.css`, method: 'GET' },
    { url: `${ORIGIN}/manifest.webmanifest`, method: 'GET' },
    { url: `${ORIGIN}/icons/icon-192.png`, method: 'GET' },
    { url: `${ORIGIN}/`, method: 'GET' },
    { url: `${ORIGIN}/index.html`, method: 'GET' },
  ]

  for (const req of mustAllow) {
    assert.equal(
      shouldBypassServiceWorker(req, ORIGIN),
      false,
      `expected SW to handle static shell asset ${req.url}`
    )
  }
})

test('public/sw.js fetch listener never calls respondWith on /api/p_static/, Range, /ws, /healthz, or /metrics and handles /assets/app.js', () => {
  const swSource = fs.readFileSync(swFilePath, 'utf8')
  const listeners = new Map<string, (event: Record<string, unknown>) => void>()

  const sandbox = {
    URL,
    Headers,
    Response,
    caches: {
      open: async () => ({
        match: async () => undefined,
        put: async () => {},
      }),
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => new Response('ok', { status: 200 }),
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: Record<string, unknown>) => void) => {
        listeners.set(type, fn)
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  }

  vm.runInNewContext(swSource, sandbox, { filename: 'sw.js' })

  const fetchListener = listeners.get('fetch')
  if (!fetchListener) {
    assert.fail('sw.js must register a fetch event listener')
  }

  const bypassedRequests = [
    { url: `${ORIGIN}/api/p_static/fixture.mp3`, method: 'GET', headers: new Headers({ Range: 'bytes=0-1023' }) },
    { url: `${ORIGIN}/api/p_static/fixture.mp3`, method: 'GET', headers: new Headers() },
    { url: `${ORIGIN}/ws`, method: 'GET', headers: new Headers() },
    { url: `${ORIGIN}/healthz`, method: 'GET', headers: new Headers() },
    { url: `${ORIGIN}/metrics`, method: 'GET', headers: new Headers() },
    { url: `${ORIGIN}/assets/app.js`, method: 'GET', headers: new Headers({ Range: 'bytes=0-63' }) },
  ]

  for (const request of bypassedRequests) {
    let responded = false
    fetchListener({
      request,
      respondWith: () => {
        responded = true
      },
    })
    assert.equal(responded, false, `sw.js must NOT call respondWith for ${request.url}`)
  }

  let handledStatic = false
  fetchListener({
    request: { url: `${ORIGIN}/assets/app.js`, method: 'GET', headers: new Headers(), mode: 'cors', destination: 'script' },
    respondWith: (promise: Promise<Response>) => {
      handledStatic = true
      void promise.catch(() => {})
    },
  })
  assert.equal(handledStatic, true, 'sw.js should handle static /assets/app.js via respondWith')
})

test('isWebPwaRuntime strictly blocks Electron/Desktop and insecure remote HTTP while allowing Web HTTPS/localhost', () => {
  // Allowed: HTTPS web and localhost web
  assert.equal(
    isWebPwaRuntime({
      isWeb: true,
      isDesktop: false,
      protocol: 'https:',
      hostname: 'music.example.com',
      isSecureContext: true,
      hasServiceWorker: true,
      userAgent: 'Mozilla/5.0 Chrome/130.0.0.0',
    }),
    true
  )
  assert.equal(
    isWebPwaRuntime({
      isWeb: true,
      isDesktop: false,
      protocol: 'http:',
      hostname: '127.0.0.1',
      isSecureContext: true,
      hasServiceWorker: true,
      userAgent: 'Mozilla/5.0 Chrome/130.0.0.0',
    }),
    true
  )

  // Blocked: Desktop build, Electron userAgent, Electron bridge, or non-secure remote HTTP
  assert.equal(
    isWebPwaRuntime({
      isWeb: false,
      isDesktop: true,
      protocol: 'http:',
      hostname: 'localhost',
      isSecureContext: true,
      hasServiceWorker: true,
    }),
    false
  )
  assert.equal(
    isWebPwaRuntime({
      isWeb: true,
      isDesktop: false,
      protocol: 'https:',
      hostname: 'music.example.com',
      isSecureContext: true,
      hasServiceWorker: true,
      userAgent: 'Mozilla/5.0 Electron/34.0.0 Chrome/130.0.0.0',
    }),
    false
  )
  assert.equal(
    isWebPwaRuntime({
      isWeb: true,
      isDesktop: false,
      protocol: 'https:',
      hostname: 'music.example.com',
      isSecureContext: true,
      hasServiceWorker: true,
      hasElectronBridge: true,
    }),
    false
  )
  assert.equal(
    isWebPwaRuntime({
      isWeb: true,
      isDesktop: false,
      protocol: 'http:',
      hostname: '192.168.1.50',
      isSecureContext: false,
      hasServiceWorker: true,
    }),
    false
  )
})
