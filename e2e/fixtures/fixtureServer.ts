import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { createDeterministicCoverPng, createDeterministicMp3 } from './audio'

export interface FixtureTrack {
  id: string
  name: string
  singer: string
  albumName: string
  interval: string
  durationSec: number
  accentHex: string
}

export const FIXTURE_TRACKS: readonly FixtureTrack[] = [
  {
    id: 'e2e-track-1',
    name: 'E2E Horizon Signal',
    singer: 'Fixture Ensemble',
    albumName: 'Deterministic Sessions',
    interval: '01:15',
    durationSec: 75,
    accentHex: '#8d3b4d',
  },
  {
    id: 'e2e-track-2',
    name: 'E2E Midnight Echo',
    singer: 'Fixture Ensemble',
    albumName: 'Deterministic Sessions',
    interval: '01:15',
    durationSec: 75,
    accentHex: '#355c7d',
  },
  {
    id: 'e2e-track-3',
    name: 'E2E Velvet Pulse',
    singer: 'Studio Calibration',
    albumName: 'Deterministic Sessions',
    interval: '01:15',
    durationSec: 75,
    accentHex: '#2f6f5e',
  },
] as const

export interface FixtureRequestLog {
  method: string
  url: string
  range?: string
  statusCode: number
}

export interface FixtureMediaServer {
  url: string
  port: number
  requests: FixtureRequestLog[]
  close: () => Promise<void>
}

interface ParsedByteRange {
  start: number
  end: number
}

function parseSingleByteRange(rangeHeader: string, totalSize: number): ParsedByteRange | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return 'invalid'

  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    const start = Math.max(0, totalSize - suffix)
    return { start, end: totalSize - 1 }
  }

  const start = Number(rawStart)
  const end = rawEnd ? Math.min(Number(rawEnd), totalSize - 1) : totalSize - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= totalSize || start > end) {
    return 'invalid'
  }
  return { start, end }
}

/**
 * Starts a deterministic local HTTP server serving real MP3 audio fixtures with
 * RFC 7233 `206 Partial Content` Range support and SVG cover artwork.
 */
export async function startFixtureMediaServer(): Promise<FixtureMediaServer> {
  const audioById = new Map<string, Buffer>()
  const coverById = new Map<string, Buffer>()
  const coverPng = createDeterministicCoverPng()
  for (const track of FIXTURE_TRACKS) {
    audioById.set(track.id, createDeterministicMp3(track.name, track.durationSec).buffer)
    coverById.set(track.id, coverPng)
  }

  const requests: FixtureRequestLog[] = []

  const server = http.createServer((req, res) => {
    const method = req.method ?? 'GET'
    const rawUrl = req.url ?? '/'
    const pathname = rawUrl.split('?')[0]
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined

    const record = (statusCode: number) => {
      requests.push({ method, url: rawUrl, range: rangeHeader, statusCode })
    }

    const trackMatch = /^\/tracks\/([a-z0-9-]+)\.mp3$/i.exec(pathname)
    if (trackMatch) {
      const audio = audioById.get(trackMatch[1])
      if (!audio) {
        record(404)
        res.writeHead(404, { 'Content-Type': 'text/plain' })
        res.end('Track fixture not found')
        return
      }

      if (rangeHeader) {
        const parsed = parseSingleByteRange(rangeHeader, audio.length)
        if (parsed === 'invalid') {
          record(416)
          res.writeHead(416, {
            'Content-Range': `bytes */${audio.length}`,
            'Accept-Ranges': 'bytes',
          })
          res.end()
          return
        }
        if (parsed) {
          const slice = audio.subarray(parsed.start, parsed.end + 1)
          record(206)
          res.writeHead(206, {
            'Content-Type': 'audio/mpeg',
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${parsed.start}-${parsed.end}/${audio.length}`,
            'Content-Length': String(slice.length),
            'Cache-Control': 'no-store',
          })
          if (method === 'HEAD') res.end()
          else res.end(slice)
          return
        }
      }

      record(200)
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(audio.length),
        'Cache-Control': 'no-store',
      })
      if (method === 'HEAD') res.end()
      else res.end(audio)
      return
    }

    const coverMatch = /^\/covers\/([a-z0-9-]+)\.png$/i.exec(pathname)
    if (coverMatch) {
      const png = coverById.get(coverMatch[1]) ?? coverPng
      record(200)
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(png.length),
        'Cache-Control': 'no-store',
      })
      if (method === 'HEAD') res.end()
      else res.end(png)
      return
    }

    record(404)
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })

  const { port } = server.address() as AddressInfo
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    async close() {
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
