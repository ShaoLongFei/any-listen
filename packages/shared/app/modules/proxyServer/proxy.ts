import fs, { type ReadStream } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { PassThrough, type Readable } from 'node:stream'

import { getMimeType } from '@koda/common/mime'
import { isUrl } from '@koda/common/utils'
import { extname, getFileStats, joinPath, removeFileIgnoreError } from '@koda/nodejs'
import { request, type Response } from '@koda/nodejs/request'

import { proxyDownloadAsset } from '../download/playbackAsset'
import { logs } from '../logs'
import { checkAllowedExt, parseRange, TEMP_FILE_EXT } from './shared'
import { proxyServerState } from './state'

export interface Result {
  statusCode: number
  headers: Response<unknown>['headers']
  body?: Readable
  cacheStatus?: 'shared' | 'legacy' | 'upstream'
}

// const NOT_FOUND_RESULT: Result = {
//   statusCode: 404,
//   headers: {
//     'content-type': 'text/plain',
//   },
// }
const RANGE_NOT_SATISFIABLE_RESULT: Result = {
  statusCode: 416,
  headers: {
    'content-type': 'text/plain',
  },
}

const getCachedFile = async (id: string, rangeHeader?: string): Promise<Result | null> => {
  const filePath = joinPath(proxyServerState.cacheDir, id)
  const stat = await getFileStats(filePath)
  if (!stat) return null
  const size = stat.size
  const range = parseRange(rangeHeader, size)
  let finalStart = 0
  let finalEnd = size - 1
  if (range) {
    if (range.start != null) {
      if (range.start >= size) return RANGE_NOT_SATISFIABLE_RESULT
      finalStart = range.start
    }
    if (range.end != null) {
      // end 超出文件长度按 RFC 7233 截断到末尾并返回 206，只有 start 越界才 416
      if (range.end >= size) range.end = size - 1
      finalEnd = range.end
    }
  }

  return {
    headers: {
      'content-range': `bytes ${finalStart}-${finalEnd}/${size}`,
      'accept-ranges': 'bytes',
      'content-length': (finalEnd - finalStart + 1).toString(),
      'content-type': getMimeType(id),
      'cache-control': 'public, max-age=31536000, immutable',
      'last-modified': stat.mtime.toUTCString(),
    },
    statusCode: range ? 206 : 200,
    body: fs.createReadStream(filePath, { start: finalStart, end: finalEnd }),
    cacheStatus: 'legacy',
  }
}

const isFullRange = (contentRange?: string, size?: number) => {
  if (!contentRange || size == null) return true
  const result = /bytes (\d+)-(\d+)(?:\/(\d+))?/.exec(contentRange)
  if (!result) return true
  const start = parseInt(result[1], 10)
  const end = parseInt(result[2], 10)
  const total = result[3] ? parseInt(result[3], 10) : size
  return start === 0 && end === total - 1
}
const hopByHopHeaders = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]
const excludeHeaders = [
  // hop-by-hop
  ...hopByHopHeaders,

  // source leaking
  'host',
  'origin',
  'referer',
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',

  // optional / credentials
  'cookie',
  'authorization',
]
const excludeResponseHeaders = [...hopByHopHeaders, 'set-cookie']
const cloneFilteredHeaders = (
  headers?: IncomingHttpHeaders,
  excludeList: string[] = excludeHeaders
): Record<string, string | string[]> => {
  const result: Record<string, string | string[]> = {}
  if (!headers) return result
  const excluded = new Set(excludeList)
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || excluded.has(k.toLowerCase())) continue
    result[k] = v
  }
  return result
}

const isPrivateOrLocalHostname = (rawHost: string): boolean => {
  const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true
  }
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  return false
}

const isSafeExternalProxyUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (isPrivateOrLocalHostname(parsed.hostname)) return false
    return true
  } catch {
    return false
  }
}

const filterResponseHeaders = (headers: Record<string, string | string[]>) => {
  const newHeaders = cloneFilteredHeaders(headers, excludeResponseHeaders)
  if (newHeaders['content-disposition']) {
    const value = newHeaders['content-disposition'] as string
    const match = /filename\*=UTF-8''[^;]+/i.exec(value)
    if (match) {
      newHeaders['content-disposition'] = `attachment; ${match[0]}`
    }
  }
  return newHeaders
}
export const proxyRequest = async (name: string, rawHeaders?: IncomingHttpHeaders): Promise<Result | null> => {
  if (name.length > 128 || !/^[\w.]+$/.test(name)) return null

  const ext = extname(name)
  if (ext && !checkAllowedExt(ext)) return null

  // shared cache (complete or currently downloading) is checked first
  const shared = proxyServerState.sharedCache.get(name)
  if (shared) {
    const size = shared.size
    // A growing file with unknown total size is a sequential HTTP response. Never
    // advertise its current write boundary as the end of a byte range.
    const match = rawHeaders?.range?.trim().match(/^bytes=(\d*)-(\d*)$/i)
    const range = size === undefined || !match || !(match[1] || match[2]) ? null : parseRange(match[0].toLowerCase(), size)
    if (range && match && ((!match[1] && Number(match[2]) === 0) || (match[1] && match[2] && Number(match[1]) > Number(match[2])))) {
      return { statusCode: 416, headers: { 'content-range': `bytes */${size}` } }
    }
    const start = range?.start ?? 0
    if (range && size !== undefined && start >= size) {
      return { statusCode: 416, headers: { 'content-range': `bytes */${size}` } }
    }
    const end = size === undefined ? undefined : Math.min(range?.end ?? size - 1, size - 1)
    const body = await proxyServerState.sharedCache.read(shared, start, end)
    if (body) return {
      statusCode: range ? 206 : 200,
      headers: {
        'accept-ranges': size === undefined ? 'none' : 'bytes',
        'content-type': getMimeType(name),
        ...(end === undefined ? {} : { 'content-length': String(end - start + 1) }),
        ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
      },
      body,
      cacheStatus: 'shared',
    }
  }
  // legacy cache
  const result = await getCachedFile(name, rawHeaders?.range)
  if (result) return result

  const proxyInfo = proxyServerState.proxyMap.get(name)
  if (!proxyInfo) return null

  const forwardHeaders = cloneFilteredHeaders(rawHeaders)

  const resp = await request<ReadStream>(proxyInfo.url, {
    ...proxyInfo.requestOptions,
    headers: {
      ...forwardHeaders,
      ...(proxyInfo.requestOptions.headers ?? {}),
    },
    needBody: true,
  })

  if (!resp.statusCode || resp.statusCode < 200 || (resp.statusCode >= 300 && resp.statusCode !== 304)) {
    resp.body?.on?.('error', () => {})
    resp.body?.destroy?.()
    console.log(`Proxy request failed: ${resp.statusCode}`)
    return null
  }

  let tee: PassThrough | undefined
  if (
    proxyInfo.enabledCache &&
    resp.statusCode !== 304 &&
    isFullRange(resp.headers['content-range'], parseInt(resp.headers['content-length'] ?? '0', 10)) &&
    !proxyServerState.activeWriteStreams.has(name)
  ) {
    // If the range is not specified, we can cache the entire file
    const filePath = joinPath(proxyServerState.cacheDir, name)
    const tempPath = `${filePath}${TEMP_FILE_EXT}`
    await removeFileIgnoreError(filePath)
    // use PassThrough to pipe the response body to both the caller and the file
    tee = new PassThrough()
    resp.body.pipe(tee)
    const writeStream = fs.createWriteStream(tempPath, { flags: 'w' })
    resp.body.pipe(writeStream)
    resp.body.on('error', (err) => {
      console.log('resp body error', err)
      logs.ProxyService.logcat.error(`resp body error, name: ${name}`, err)
      tee?.destroy(err)
      writeStream.destroy()
      void removeFileIgnoreError(tempPath)
    })
    writeStream.on('finish', () => {
      fs.rename(tempPath, filePath, (err) => {
        if (err) fs.unlink(tempPath, () => {})
      })
    })
    writeStream.on('error', (err) => {
      logs.ProxyService.logcat.error(`writeStream error, name: ${name}`, err)
      fs.unlink(tempPath, () => {})
    })
    writeStream.on('close', () => {
      proxyServerState.activeWriteStreams.delete(name)
    })
    proxyServerState.activeWriteStreams.set(name, writeStream)
  }
  return {
    statusCode: resp.statusCode,
    headers: filterResponseHeaders(resp.headers),
    body: tee || resp.body,
    cacheStatus: 'upstream',
  }
}

export { proxyDownloadAsset }

export const proxyRequestByUrl = async (url: string, rawHeaders?: IncomingHttpHeaders): Promise<Result | null> => {
  if (url.length > 4096 || !isUrl(url) || !isSafeExternalProxyUrl(url)) {
    logs.ProxyService.logcat.warn(`Blocked or invalid proxy URL: ${url}`)
    return null
  }

  const ext = extname(url)
  if (ext && !checkAllowedExt(ext)) {
    logs.ProxyService.logcat.warn(`Not allowed file type: ${ext}, url: ${url}`)
    return null
  }

  const forwardHeaders = cloneFilteredHeaders(rawHeaders)

  const resp = await request<ReadStream>(url, {
    headers: forwardHeaders,
    needBody: true,
  })

  if (!resp.statusCode || resp.statusCode < 200 || (resp.statusCode >= 300 && resp.statusCode !== 304)) {
    resp.body?.on?.('error', () => {})
    resp.body?.destroy?.()
    logs.ProxyService.logcat.warn(`Proxy request failed: ${resp.statusCode}, url: ${url}, headers: ${JSON.stringify(forwardHeaders)}`)
    console.log(`Proxy request failed: ${resp.statusCode}`)
    return null
  }

  return {
    statusCode: resp.statusCode,
    headers: filterResponseHeaders(resp.headers),
    body: resp.body,
  }
}
