import fs from 'node:fs'
import fsp from 'node:fs/promises'
import type { IncomingHttpHeaders } from 'node:http'
import path from 'node:path'
import type { Readable } from 'node:stream'

import { DOWNLOAD_ASSET_PATH, MEDIA_FILE_TYPES, PIC_FILE_TYPES, PROXY_SERVER_PATH } from '@any-listen/common/constants'
import { getMimeType } from '@any-listen/common/mime'
import { buildVirtualPublicPath } from '@any-listen/common/tools'

import { getCurrentAccountScope } from '../../common/accountScope'
import { parseRange } from '../proxyServer/shared'
import { proxyServerState } from '../proxyServer/state'
import type { DownloadAssetKind, GlobalDownloadFilePool } from './filePool'
import type { DownloadManager } from './manager'
import { buildDownloadTrackKey, isSafeAssetFileKey } from './quality'
import type { DownloadDbAdapter } from './types'

export type DownloadRouteAssetKind = 'audio' | 'cover'

export interface DownloadAssetResult {
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  body?: Readable
}

export interface DownloadAssetRuntime {
  filePool: GlobalDownloadFilePool
  db: Pick<DownloadDbAdapter, 'dlGetTrack'>
  manager?: DownloadManager | null
  warn?: (message: string) => void
}

const ROUTE_KIND_TO_DIR: Record<DownloadRouteAssetKind, DownloadAssetKind> = {
  audio: 'audio',
  cover: 'covers',
}

const ALLOWED_AUDIO_EXTS = new Set<string>(MEDIA_FILE_TYPES)
const ALLOWED_COVER_EXTS = new Set<string>([...PIC_FILE_TYPES, 'avif', 'bmp'])

const STRICT_RANGE_RE = /^bytes=(\d*)-(\d*)$/i

let runtime: DownloadAssetRuntime | null = null
const missingAudioByScope = new Map<string, Set<string>>()
const missingCoverByScope = new Map<string, Set<string>>()

const markInMap = (store: Map<string, Set<string>>, scope: string, trackKey: string): boolean => {
  let set = store.get(scope)
  if (!set) {
    set = new Set<string>()
    store.set(scope, set)
  }
  if (set.has(trackKey)) return false
  set.add(trackKey)
  return true
}

const clearInMap = (store: Map<string, Set<string>>, scope: string, trackKey: string): void => {
  const set = store.get(scope)
  if (!set) return
  set.delete(trackKey)
  if (set.size === 0) store.delete(scope)
}

export const markDownloadTrackMissing = (scope: string, trackKey: string): boolean => {
  return markInMap(missingAudioByScope, scope, trackKey)
}

export const isDownloadTrackMissing = (scope: string, trackKey: string): boolean => {
  return missingAudioByScope.get(scope)?.has(trackKey) ?? false
}

export const clearDownloadTrackMissing = (scope: string, trackKey: string): void => {
  clearInMap(missingAudioByScope, scope, trackKey)
  clearInMap(missingCoverByScope, scope, trackKey)
}

const markDownloadCoverMissing = (scope: string, trackKey: string): boolean => {
  return markInMap(missingCoverByScope, scope, trackKey)
}

const clearDownloadCoverMissing = (scope: string, trackKey: string): void => {
  clearInMap(missingCoverByScope, scope, trackKey)
}

export const setDownloadAssetRuntime = (next: DownloadAssetRuntime | null): void => {
  runtime = next
  if (!next) {
    missingAudioByScope.clear()
    missingCoverByScope.clear()
  }
}

export const tryGetDownloadManager = (): DownloadManager | null => {
  return runtime?.manager ?? null
}

const warnMissingAsset = (message: string): void => {
  if (runtime?.warn) {
    runtime.warn(message)
  } else {
    console.warn(message)
  }
}

const isRouteAssetKind = (kind: string): kind is DownloadRouteAssetKind => kind === 'audio' || kind === 'cover'

const isAllowedAssetExt = (kind: DownloadRouteAssetKind, fileKey: string): boolean => {
  const dotIdx = fileKey.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === fileKey.length - 1) return false
  const ext = fileKey.slice(dotIdx + 1).toLowerCase()
  return kind === 'audio' ? ALLOWED_AUDIO_EXTS.has(ext) : ALLOWED_COVER_EXTS.has(ext)
}

const resolveDownloadAssetBaseUrl = (): string => {
  const baseUrl = proxyServerState.proxyBaseUrl
  if (baseUrl.endsWith(PROXY_SERVER_PATH)) {
    return `${baseUrl.slice(0, -PROXY_SERVER_PATH.length)}${DOWNLOAD_ASSET_PATH}`
  }
  if (baseUrl) {
    return `${baseUrl.replace(/\/+$/, '')}${DOWNLOAD_ASSET_PATH}`
  }
  return DOWNLOAD_ASSET_PATH
}

export const buildDownloadAssetUrl = (kind: DownloadRouteAssetKind, fileKey: string): string => {
  return buildVirtualPublicPath(resolveDownloadAssetBaseUrl(), `${kind}/${fileKey}`)
}

const rangeNotSatisfiable = (size: number): DownloadAssetResult => ({
  statusCode: 416,
  headers: {
    'content-type': 'text/plain',
    'content-range': `bytes */${size}`,
  },
})

export const serveDownloadAsset = async (
  downloadsRootDir: string,
  kind: string,
  fileKey: string,
  headers: IncomingHttpHeaders = {}
): Promise<DownloadAssetResult | null> => {
  if (!isRouteAssetKind(kind)) return null
  if (!isSafeAssetFileKey(fileKey)) return null
  if (!isAllowedAssetExt(kind, fileKey)) return null

  const baseDir = path.resolve(downloadsRootDir, ROUTE_KIND_TO_DIR[kind])
  const candidatePath = path.resolve(baseDir, fileKey)
  if (!candidatePath.startsWith(`${baseDir}${path.sep}`)) return null

  let realFile: string
  let stat: fs.Stats
  try {
    const [resolvedBase, resolvedFile] = await Promise.all([fsp.realpath(baseDir), fsp.realpath(candidatePath)])
    if (!resolvedFile.startsWith(`${resolvedBase}${path.sep}`)) return null
    stat = await fsp.stat(resolvedFile)
    if (!stat.isFile() || stat.size <= 0) return null
    realFile = resolvedFile
  } catch {
    return null
  }

  const size = stat.size
  const rawRange = typeof headers.range === 'string' ? headers.range.trim() : undefined
  const rangeMatch = rawRange ? STRICT_RANGE_RE.exec(rawRange) : null
  const hasRangeBounds = Boolean(rangeMatch && (rangeMatch[1] || rangeMatch[2]))

  let statusCode = 200
  let finalStart = 0
  let finalEnd = size - 1

  if (rangeMatch && hasRangeBounds) {
    const startRaw = rangeMatch[1]
    const endRaw = rangeMatch[2]
    if ((!startRaw && Number(endRaw) === 0) || (startRaw && endRaw && Number(startRaw) > Number(endRaw))) {
      return rangeNotSatisfiable(size)
    }
    const parsed = parseRange(rangeMatch[0].toLowerCase(), size)
    if (!parsed || (parsed.start == null && parsed.end == null)) {
      return rangeNotSatisfiable(size)
    }
    if (parsed.start != null) {
      if (parsed.start >= size) return rangeNotSatisfiable(size)
      finalStart = parsed.start
    }
    if (parsed.end != null) {
      finalEnd = Math.min(parsed.end, size - 1)
    }
    if (finalStart > finalEnd) {
      return rangeNotSatisfiable(size)
    }
    statusCode = 206
  }

  const responseHeaders: Record<string, string | string[] | undefined> = {
    'accept-ranges': 'bytes',
    'content-type': getMimeType(fileKey),
    'content-length': String(finalEnd - finalStart + 1),
    'cache-control': 'private, no-cache',
    'last-modified': stat.mtime.toUTCString(),
  }
  if (statusCode === 206) {
    responseHeaders['content-range'] = `bytes ${finalStart}-${finalEnd}/${size}`
  }

  return {
    statusCode,
    headers: responseHeaders,
    body: fs.createReadStream(realFile, { start: finalStart, end: finalEnd }),
  }
}

export const proxyDownloadAsset = async (
  kind: string,
  fileKey: string,
  headers: IncomingHttpHeaders = {}
): Promise<DownloadAssetResult | null> => {
  if (!runtime) return null
  return serveDownloadAsset(runtime.filePool.rootDir, kind, fileKey, headers)
}

export const resolveDownloadedPlaybackUrl = async (
  musicInfo: AnyListen.Music.MusicInfo
): Promise<{ url: string; quality: string } | null> => {
  if (!runtime) return null
  const scope = getCurrentAccountScope()
  const trackKey = buildDownloadTrackKey(musicInfo)
  let record: AnyListen.DownloadV2.DownloadedTrackRecord | null
  try {
    record = await runtime.db.dlGetTrack(trackKey)
  } catch {
    return null
  }
  if (!record?.audioFileKey) return null
  if (!(await runtime.filePool.hasFile('audio', record.audioFileKey))) {
    if (markDownloadTrackMissing(scope, trackKey)) {
      warnMissingAsset(
        `[download] Missing audio file on disk for track "${trackKey}" (${record.audioFileKey}); falling back to online playback`
      )
    }
    return null
  }
  clearDownloadTrackMissing(scope, trackKey)
  return {
    url: buildDownloadAssetUrl('audio', record.audioFileKey),
    quality: record.actualQuality,
  }
}

export const resolveDownloadedCoverUrl = async (musicInfo: AnyListen.Music.MusicInfo): Promise<string | null> => {
  if (!runtime) return null
  const scope = getCurrentAccountScope()
  const trackKey = buildDownloadTrackKey(musicInfo)
  let record: AnyListen.DownloadV2.DownloadedTrackRecord | null
  try {
    record = await runtime.db.dlGetTrack(trackKey)
  } catch {
    return null
  }
  if (!record?.coverFileKey) return null
  if (!(await runtime.filePool.hasFile('covers', record.coverFileKey))) {
    if (markDownloadCoverMissing(scope, trackKey)) {
      warnMissingAsset(
        `[download] Missing cover file on disk for track "${trackKey}" (${record.coverFileKey}); falling back to online cover`
      )
    }
    return null
  }
  clearDownloadCoverMissing(scope, trackKey)
  return buildDownloadAssetUrl('cover', record.coverFileKey)
}
