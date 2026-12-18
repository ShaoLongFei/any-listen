import http from 'node:http'
import https from 'node:https'
import qs from 'node:querystring'
import type { Readable } from 'node:stream'
import zlib from 'node:zlib'

import type { Options, Response } from './request'

export type { Options, Response }
export type NeedBodyType = Readable

const defaultOptions = {
  timeout: 15000,
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
  },
  maxRedirect: 5,
  retryNum: 3,
} as const

const CONTENT_TYPE = {
  json: 'application/json',
  form: 'application/x-www-form-urlencoded',
  text: 'text/plain',
  formdata: 'multipart/form-data',
  xml: 'application/xml',
  binary: 'application/octet-stream',
} as const

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504])
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'])

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 })
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 })

let configuredProxyUrl: string | null = null

export const setProxy = (url?: string) => {
  configuredProxyUrl = url || null
}

export const setProxyByHost = (host?: string, port?: string) => {
  setProxy(host ? `http://${host}:${port}` : undefined)
}

const buildMultipartBody = (data: Record<string, string | Buffer | Uint8Array>) => {
  const boundary = `----AnyListenBoundary${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`
  const chunks: Buffer[] = []
  for (const [key, value] of Object.entries(data)) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    if (typeof value === 'string') {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${key}"\r\n\r\n`))
      chunks.push(Buffer.from(value, 'utf8'))
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${key}"; filename="${key}"\r\n`))
      chunks.push(Buffer.from('Content-Type: application/octet-stream\r\n\r\n'))
      chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  }
}

const hasHeader = (headers: Record<string, string | string[]>, lowerName: string) => {
  return Object.keys(headers).some((k) => k.toLowerCase() === lowerName)
}

const getHeaderValue = (headers: Record<string, string | string[]>, lowerName: string): string | undefined => {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerName) {
      return Array.isArray(v) ? v.join(', ') : v
    }
  }
  return undefined
}

const buildRequestBody = (options: Options): [Record<string, string | string[]>, Buffer | undefined] => {
  let contentType: string | undefined
  let body: Buffer | undefined

  if (options.json != null) {
    contentType = CONTENT_TYPE.json
    body = Buffer.from(JSON.stringify(options.json), 'utf8')
  } else if (options.form != null) {
    contentType = CONTENT_TYPE.form
    body = Buffer.from(qs.stringify(options.form as Record<string, string | number | boolean>), 'utf8')
  } else if (options.binary != null) {
    contentType = CONTENT_TYPE.binary
    body = Buffer.isBuffer(options.binary)
      ? options.binary
      : Buffer.from(options.binary.buffer, options.binary.byteOffset, options.binary.byteLength)
  } else if (options.formdata != null) {
    const mp = buildMultipartBody(options.formdata)
    contentType = mp.contentType
    body = mp.body
  } else if (options.xml != null) {
    contentType = CONTENT_TYPE.xml
    body = Buffer.from(options.xml, 'utf8')
  } else if (options.text != null) {
    contentType = CONTENT_TYPE.text
    body = Buffer.from(options.text, 'utf8')
  }

  const finalHeaders: Record<string, string | string[]> = {
    ...defaultOptions.headers,
    ...(options.headers ?? {}),
  }

  if (contentType && !hasHeader(finalHeaders, 'content-type')) {
    finalHeaders['Content-Type'] = contentType
  }
  if (body && !hasHeader(finalHeaders, 'content-length')) {
    finalHeaders['Content-Length'] = String(body.byteLength)
  }

  return [finalHeaders, body]
}

const appendQuery = (rawUrl: string, query?: Options['query']): string => {
  if (!query) return rawUrl
  const u = new URL(rawUrl)
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue
    u.searchParams.set(k, String(v))
  }
  return u.toString()
}

const createAbortError = () => {
  const err = new Error('The operation was aborted')
  err.name = 'AbortError'
  return err
}

const waitWithSignal = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(createAbortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

const readStreamToBuffer = (stream: Readable, signal?: AbortSignal): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      stream.destroy()
      reject(createAbortError())
      return
    }
    const chunks: Buffer[] = []
    const onAbort = () => {
      stream.destroy()
      reject(createAbortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    })
    stream.on('end', () => {
      signal?.removeEventListener('abort', onAbort)
      resolve(Buffer.concat(chunks))
    })
    stream.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
  })

const decompressIfNeeded = (buf: Buffer, encoding?: string): Buffer => {
  if (!encoding || !buf.byteLength) return buf
  const enc = encoding.toLowerCase().trim()
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf)
    if (enc === 'deflate') return zlib.inflateSync(buf)
    if (enc === 'br') return zlib.brotliDecompressSync(buf)
  } catch {
    return buf
  }
  return buf
}

interface RawHttpResult {
  res: http.IncomingMessage
  history: string[]
}

const performSingleRequest = (
  targetUrl: string,
  method: string,
  headers: Record<string, string | string[]>,
  body: Buffer | undefined,
  timeout: number,
  maxRedirect: number,
  signal: AbortSignal | undefined,
  history: string[]
): Promise<RawHttpResult> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }

    const parsed = new URL(targetUrl)
    const isHttps = parsed.protocol === 'https:'
    const client = isHttps ? https : http

    const reqHeaders: Record<string, string | string[]> = { ...headers }
    if (configuredProxyUrl && !isHttps) {
      // Basic HTTP proxy passthrough if ever configured
      const proxy = new URL(configuredProxyUrl)
      reqHeaders.Host = parsed.host
      const req = http.request(
        {
          hostname: proxy.hostname,
          port: proxy.port || 80,
          path: parsed.href,
          method,
          headers: reqHeaders,
          agent: httpAgent,
          timeout,
        },
        handleResponse
      )
      wireReq(req)
      return
    }

    const req = client.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout,
      },
      handleResponse
    )

    wireReq(req)

    function wireReq(clientReq: http.ClientRequest) {
      let settled = false
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
      }
      const fail = (err: Error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      }
      const onAbort = () => {
        clientReq.destroy(createAbortError())
        fail(createAbortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      clientReq.on('timeout', () => {
        const err = new Error(`Request timeout after ${timeout}ms: ${targetUrl}`)
        ;(err as NodeJS.ErrnoException).code = 'ETIMEDOUT'
        clientReq.destroy(err)
      })
      clientReq.on('error', (err) => {
        fail(err)
      })

      if (body && method !== 'GET' && method !== 'HEAD') {
        clientReq.end(body)
      } else {
        clientReq.end()
      }

      ;(clientReq as unknown as { __markSettled: () => void }).__markSettled = () => {
        settled = true
        cleanup()
      }
    }

    function handleResponse(res: http.IncomingMessage) {
      const reqRef = res.req as unknown as { __markSettled?: () => void }
      reqRef?.__markSettled?.()

      const status = res.statusCode ?? 0
      const location = res.headers.location
      if (REDIRECT_STATUS_CODES.has(status) && location && maxRedirect > 0) {
        res.resume()
        let nextUrl: string
        try {
          nextUrl = new URL(location, targetUrl).toString()
        } catch {
          resolve({ res, history })
          return
        }
        const nextMethod = status === 301 || status === 302 || status === 303 ? 'GET' : method
        const nextHeaders = { ...headers }
        if (nextMethod === 'GET') {
          for (const k of Object.keys(nextHeaders)) {
            const lk = k.toLowerCase()
            if (lk === 'content-length' || lk === 'content-type') delete nextHeaders[k]
          }
        }
        // Strip host header across redirects
        for (const k of Object.keys(nextHeaders)) {
          if (k.toLowerCase() === 'host') delete nextHeaders[k]
        }
        const nextBody = nextMethod === 'GET' ? undefined : body
        performSingleRequest(
          nextUrl,
          nextMethod,
          nextHeaders,
          nextBody,
          timeout,
          maxRedirect - 1,
          signal,
          [...history, nextUrl]
        )
          .then(resolve)
          .catch(reject)
        return
      }

      resolve({ res, history })
    }
  })

const isRetryableError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; code?: string; message?: string }
  if (e.name === 'AbortError') return false
  const code = e.code ?? ''
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EPIPE' ||
    code === 'EAI_AGAIN' ||
    code === 'ENOTFOUND' ||
    code === 'ERR_SOCKET_CLOSED'
  ) {
    return true
  }
  return typeof e.message === 'string' && /socket hang up|ECONNRESET|ETIMEDOUT/i.test(e.message)
}

export const request = async <T = unknown>(url: string, options: Options = {}): Promise<Response<T>> => {
  const method = options.method?.toUpperCase() ?? 'GET'
  const timeout = options.timeout ?? defaultOptions.timeout
  const maxRedirect = options.maxRedirect ?? defaultOptions.maxRedirect
  const maxRetries = options.retryNum ?? defaultOptions.retryNum
  const targetUrl = appendQuery(url, options.query)
  const [headers, body] = buildRequestBody(options)
  const canRetry = IDEMPOTENT_METHODS.has(method)

  let attempt = 0
  while (true) {
    try {
      const { res, history } = await performSingleRequest(
        targetUrl,
        method,
        headers,
        body,
        timeout,
        maxRedirect,
        options.signal,
        [targetUrl]
      )

      const statusCode = res.statusCode
      if (canRetry && attempt < maxRetries && statusCode != null && RETRYABLE_STATUS_CODES.has(statusCode)) {
        res.resume()
        attempt++
        const delay = Math.min(500 * Math.pow(2, attempt - 1), 6000)
        await waitWithSignal(delay, options.signal)
        continue
      }

      const responseHeaders = res.headers as Response<T>['headers']

      if (options.needBody) {
        return {
          headers: responseHeaders,
          statusCode,
          statusMessage: res.statusMessage,
          body: res as unknown as T,
          history,
        } satisfies Omit<Response<T>, 'raw'> as Response<T>
      }

      const rawBuf = await readStreamToBuffer(res, options.signal)

      if (options.needRaw) {
        return {
          headers: responseHeaders,
          statusCode,
          statusMessage: res.statusMessage,
          raw: new Uint8Array(rawBuf.buffer, rawBuf.byteOffset, rawBuf.byteLength),
          history,
        } satisfies Omit<Response<T>, 'body'> as Response<T>
      }

      const decodedBuf = decompressIfNeeded(rawBuf, res.headers['content-encoding'])
      let parsedBody = decodedBuf.toString('utf8') as T
      const reqContentType = getHeaderValue(headers, 'content-type')
      if (!reqContentType || reqContentType.includes(CONTENT_TYPE.json)) {
        try {
          parsedBody = JSON.parse(parsedBody as string) as T
        } catch {}
      }
      return {
        body: parsedBody,
        headers: responseHeaders,
        statusCode,
        statusMessage: res.statusMessage,
        history,
      } satisfies Omit<Response<T>, 'raw'> as Response<T>
    } catch (err) {
      if (canRetry && attempt < maxRetries && isRetryableError(err)) {
        attempt++
        const delay = Math.min(500 * Math.pow(2, attempt - 1), 6000)
        await waitWithSignal(delay, options.signal)
        continue
      }
      throw err
    }
  }
}

export const verifyResource = async (url: string, opts: Options = {}) => {
  const resp = await request(url, {
    ...opts,
    timeout: opts.timeout ?? 5000,
    retryNum: 0,
    headers: {
      ...(opts.headers ?? {}),
      Range: 'bytes=0-1',
    },
  })
  if (!resp.statusCode || resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`verify proxy request failed: [${url}] ${resp.statusCode}`)
  }
}

export const verifyResourceBoolean = async (url: string, opts: Options = {}) => {
  return verifyResource(url, opts)
    .then(() => true)
    .catch(() => false)
}
