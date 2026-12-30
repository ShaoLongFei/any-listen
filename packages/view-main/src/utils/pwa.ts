export interface ServiceWorkerRequestLike {
  url: string
  method?: string
  headers?: Headers | Record<string, string | undefined> | null
  destination?: string
}

export interface PwaRuntimeEnv {
  isWeb: boolean
  isDesktop: boolean
  protocol: string
  hostname: string
  isSecureContext?: boolean
  hasServiceWorker: boolean
  userAgent?: string
  hasElectronBridge?: boolean
}

export interface PwaStatusSnapshot {
  offline: boolean
  reconnecting: boolean
  updateAvailable: boolean
  updateDismissed: boolean
}

const BYPASS_PREFIXES = ['/api', '/ws', '/healthz', '/metrics'] as const
const MEDIA_EXT_RE = /\.(?:mp3|flac|wav|ogg|m4a|aac|opus|webm|mp4|m3u8|ts)$/i

function hasRangeHeader(headers: ServiceWorkerRequestLike['headers']): boolean {
  if (!headers) return false
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.has('range')
  }
  if (typeof (headers as { has?: unknown }).has === 'function') {
    const headerBag = headers as { has: (name: string) => boolean }
    return headerBag.has('range') || headerBag.has('Range')
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'range' && value != null && value !== '') {
      return true
    }
  }
  return false
}

function matchesBypassPrefix(pathname: string): boolean {
  for (const prefix of BYPASS_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return true
    }
  }
  return false
}

/**
 * Pure request-bypass predicate matching `packages/view-main/public/sw.js`.
 * Returns `true` when the Service Worker MUST NOT intercept or buffer the request.
 */
export function shouldBypassServiceWorker(
  request: ServiceWorkerRequestLike,
  currentOrigin = 'http://localhost'
): boolean {
  const method = (request.method ?? 'GET').toUpperCase()
  if (method !== 'GET') return true

  if (hasRangeHeader(request.headers)) return true

  const destination = request.destination ?? ''
  if (destination === 'audio' || destination === 'video') return true

  let parsedUrl: URL
  try {
    parsedUrl = new URL(request.url, currentOrigin || 'http://localhost')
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

export function isLocalhostHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase()
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '[::1]' ||
    normalized === '::1' ||
    normalized.endsWith('.localhost')
  )
}

/**
 * Strictly guards Service Worker registration so it ONLY runs in secure/localhost
 * Web browser environments and NEVER in Electron / Desktop native runtimes.
 */
export function isWebPwaRuntime(env: PwaRuntimeEnv): boolean {
  if (!env.isWeb || env.isDesktop) return false
  if (!env.hasServiceWorker) return false
  if (env.hasElectronBridge) return false
  if (env.userAgent && /\bElectron\b/i.test(env.userAgent)) return false

  if (env.protocol === 'https:') return true
  if (env.protocol === 'http:' && isLocalhostHost(env.hostname)) return true
  return Boolean(env.isSecureContext && (env.protocol === 'https:' || env.protocol === 'http:'))
}

type StatusListener = (snapshot: PwaStatusSnapshot) => void

let state: PwaStatusSnapshot = {
  offline: false,
  reconnecting: false,
  updateAvailable: false,
  updateDismissed: false,
}

const listeners = new Set<StatusListener>()
let activeRegistration: ServiceWorkerRegistration | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let initialized = false
let reloadingForUpdate = false

function emitStatus(): void {
  const snapshot: PwaStatusSnapshot = { ...state }
  for (const listener of listeners) {
    listener(snapshot)
  }
}

function updateState(patch: Partial<PwaStatusSnapshot>): void {
  state = { ...state, ...patch }
  emitStatus()
}

export function getPwaStatus(): PwaStatusSnapshot {
  return { ...state }
}

export function subscribePwaStatus(listener: StatusListener): () => void {
  listeners.add(listener)
  listener(getPwaStatus())
  return () => {
    listeners.delete(listener)
  }
}

export function dismissPwaUpdate(): void {
  updateState({ updateDismissed: true })
}

export function applyPwaUpdate(): void {
  const waiting = activeRegistration?.waiting
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' })
    return
  }
  if (typeof window !== 'undefined') {
    window.location.reload()
  }
}

function readBrowserPwaEnv(): PwaRuntimeEnv {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isWeb: false,
      isDesktop: true,
      protocol: '',
      hostname: '',
      hasServiceWorker: false,
    }
  }
  const winRecord = window as unknown as Record<string, unknown>
  const hasElectronBridge = Boolean(winRecord.electron || winRecord.electronAPI || winRecord.lxDesktop)
  return {
    isWeb: Boolean(import.meta.env?.VITE_IS_WEB),
    isDesktop: Boolean(import.meta.env?.VITE_IS_DESKTOP),
    protocol: window.location.protocol,
    hostname: window.location.hostname,
    isSecureContext: window.isSecureContext,
    hasServiceWorker: 'serviceWorker' in navigator,
    userAgent: navigator.userAgent,
    hasElectronBridge,
  }
}

export function initPwa(): () => void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return () => {}
  }

  // Never initialize PWA / Service Worker on Desktop or Electron runtimes.
  if (!import.meta.env?.VITE_IS_WEB || import.meta.env?.VITE_IS_DESKTOP) {
    return () => {}
  }

  if (initialized) {
    return () => {}
  }
  initialized = true

  updateState({ offline: navigator.onLine === false, reconnecting: false })

  const handleOffline = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    updateState({ offline: true, reconnecting: false })
  }

  const handleOnline = () => {
    const wasOffline = state.offline
    updateState({ offline: false, reconnecting: wasOffline })
    if (wasOffline) {
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        updateState({ reconnecting: false })
      }, 2800)
    }
    void activeRegistration?.update().catch(() => {})
  }

  window.addEventListener('offline', handleOffline)
  window.addEventListener('online', handleOnline)

  let removeControllerListener: (() => void) | null = null

  const runtimeEnv = readBrowserPwaEnv()
  if (isWebPwaRuntime(runtimeEnv)) {
    const onControllerChange = () => {
      if (reloadingForUpdate) return
      if (!state.updateAvailable) return
      reloadingForUpdate = true
      window.location.reload()
    }

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)
    removeControllerListener = () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    }

    const bindRegistration = (registration: ServiceWorkerRegistration) => {
      activeRegistration = registration
      if (registration.waiting && navigator.serviceWorker.controller) {
        updateState({ updateAvailable: true, updateDismissed: false })
      }
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            updateState({ updateAvailable: true, updateDismissed: false })
          }
        })
      })
    }

    void navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then(bindRegistration)
      .catch(() => {
        // Silently degrade if SW registration is unavailable (e.g. private/restricted browser context).
      })
  }

  return () => {
    window.removeEventListener('offline', handleOffline)
    window.removeEventListener('online', handleOnline)
    removeControllerListener?.()
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    initialized = false
  }
}
