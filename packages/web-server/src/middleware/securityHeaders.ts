import type Koa from 'koa'

export interface SecurityHeadersOptions {
  /** Override the default Content-Security-Policy header value. */
  contentSecurityPolicy?: string
  /** Override the default Permissions-Policy header value. */
  permissionsPolicy?: string
  /** Override the default Referrer-Policy header value. */
  referrerPolicy?: string
  /** Override the default X-Frame-Options header value. */
  frameOptions?: string
}

/**
 * Default CSP calibrated for Any Listen Web:
 * - Svelte UI & bootstrap scripts in index.html / lyric/index.html ('self' 'unsafe-inline')
 * - JamesDSP WebAssembly DSP engine ('wasm-unsafe-eval')
 * - AudioWorklet & Web Worker scripts ('self' blob:)
 * - Inline styles & journal theme tokens (style-src 'self' 'unsafe-inline')
 * - Cover artwork from HTTPS, data URIs, and blob URLs (img-src 'self' https: data: blob:)
 * - Audio streams from same-origin proxy, HTTPS, blob, and data URLs
 * - WebSocket IPC + fetch connections ('self' ws: wss: https: blob:)
 */
export const DEFAULT_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "media-src 'self' https: blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss: https: blob:",
].join('; ')

export const DEFAULT_PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'interest-cohort=()',
].join(', ')

export const DEFAULT_REFERRER_POLICY = 'strict-origin-when-cross-origin'
export const DEFAULT_FRAME_OPTIONS = 'SAMEORIGIN'

export const createSecurityHeadersMiddleware = (options: SecurityHeadersOptions = {}): Koa.Middleware => {
  const csp = options.contentSecurityPolicy ?? DEFAULT_CONTENT_SECURITY_POLICY
  const permissionsPolicy = options.permissionsPolicy ?? DEFAULT_PERMISSIONS_POLICY
  const referrerPolicy = options.referrerPolicy ?? DEFAULT_REFERRER_POLICY
  const frameOptions = options.frameOptions ?? DEFAULT_FRAME_OPTIONS

  const securityHeadersMiddleware: Koa.Middleware = async (ctx, next) => {
    ctx.set('X-Content-Type-Options', 'nosniff')
    ctx.set('Referrer-Policy', referrerPolicy)
    ctx.set('X-Frame-Options', frameOptions)
    ctx.set('Permissions-Policy', permissionsPolicy)
    ctx.set('Content-Security-Policy', csp)
    return next()
  }

  return securityHeadersMiddleware
}

export default createSecurityHeadersMiddleware
