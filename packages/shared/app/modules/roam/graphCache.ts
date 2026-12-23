import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export interface CachedWyMapping {
  wySongId: string
  wyArtistId?: string
  updatedAt: number
}

export interface CachedSimiPlaylists {
  playlists: Array<{ id: string; name: string; trackCount: number }>
  updatedAt: number
}

export interface CachedPlaylistIds {
  trackIds: string[]
  tags: string[]
  name: string
  updatedAt: number
}

export interface CachedSimiSongs {
  tracks: AnyListen.Music.MusicInfoOnline[]
  updatedAt: number
}

export interface CachedArtistTop {
  tracks: AnyListen.Music.MusicInfoOnline[]
  updatedAt: number
}

export interface RoamGraphCacheData {
  wyMappings: Record<string, CachedWyMapping>
  simiPlaylists: Record<string, CachedSimiPlaylists>
  playlistIds: Record<string, CachedPlaylistIds>
  simiSongs: Record<string, CachedSimiSongs>
  artistTops: Record<string, CachedArtistTop>
}

const GRAPH_TTL_MS = 14 * 24 * 60 * 60 * 1000
const MAPPING_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_ENTRIES_PER_BUCKET = 300

const emptyData = (): RoamGraphCacheData => ({
  wyMappings: {},
  simiPlaylists: {},
  playlistIds: {},
  simiSongs: {},
  artistTops: {},
})

const pruneBucket = <T extends { updatedAt: number }>(
  bucket: Record<string, T>,
  ttlMs: number,
  now: number,
  maxEntries = MAX_ENTRIES_PER_BUCKET
) => {
  const entries = Object.entries(bucket).filter(([, v]) => v && now - v.updatedAt < ttlMs)
  if (entries.length > maxEntries) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    entries.length = maxEntries
  }
  return Object.fromEntries(entries)
}

export class RoamGraphCache {
  private data: RoamGraphCacheData
  private readonly save?: (data: RoamGraphCacheData) => void | Promise<void>
  private writeQueue: Promise<void> = Promise.resolve()
  private flushTimer: NodeJS.Timeout | null = null

  constructor(data?: Partial<RoamGraphCacheData>, save?: (data: RoamGraphCacheData) => void | Promise<void>) {
    this.save = save
    const now = Date.now()
    this.data = {
      wyMappings: pruneBucket(data?.wyMappings ?? {}, MAPPING_TTL_MS, now, 600),
      simiPlaylists: pruneBucket(data?.simiPlaylists ?? {}, GRAPH_TTL_MS, now),
      playlistIds: pruneBucket(data?.playlistIds ?? {}, GRAPH_TTL_MS, now),
      simiSongs: pruneBucket(data?.simiSongs ?? {}, GRAPH_TTL_MS, now),
      artistTops: pruneBucket(data?.artistTops ?? {}, GRAPH_TTL_MS, now, 200),
    }
  }

  getWyMapping(fingerprint: string, now = Date.now()): CachedWyMapping | null {
    const entry = this.data.wyMappings[fingerprint]
    if (!entry || now - entry.updatedAt >= MAPPING_TTL_MS) return null
    return entry
  }

  setWyMapping(fingerprint: string, value: Omit<CachedWyMapping, 'updatedAt'>): void {
    this.data.wyMappings[fingerprint] = { ...value, updatedAt: Date.now() }
    this.scheduleFlush()
  }

  getSimiPlaylists(wySongId: string, now = Date.now()): CachedSimiPlaylists | null {
    const entry = this.data.simiPlaylists[wySongId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setSimiPlaylists(wySongId: string, playlists: CachedSimiPlaylists['playlists']): void {
    this.data.simiPlaylists[wySongId] = { playlists, updatedAt: Date.now() }
    this.scheduleFlush()
  }

  getPlaylistIds(playlistId: string, now = Date.now()): CachedPlaylistIds | null {
    const entry = this.data.playlistIds[playlistId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setPlaylistIds(playlistId: string, value: Omit<CachedPlaylistIds, 'updatedAt'>): void {
    this.data.playlistIds[playlistId] = { ...value, updatedAt: Date.now() }
    this.scheduleFlush()
  }

  getSimiSongs(wySongId: string, now = Date.now()): CachedSimiSongs | null {
    const entry = this.data.simiSongs[wySongId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setSimiSongs(wySongId: string, tracks: AnyListen.Music.MusicInfoOnline[]): void {
    this.data.simiSongs[wySongId] = { tracks, updatedAt: Date.now() }
    this.scheduleFlush()
  }

  getArtistTop(wyArtistId: string, now = Date.now()): CachedArtistTop | null {
    const entry = this.data.artistTops[wyArtistId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setArtistTop(wyArtistId: string, tracks: AnyListen.Music.MusicInfoOnline[]): void {
    this.data.artistTops[wyArtistId] = { tracks, updatedAt: Date.now() }
    this.scheduleFlush()
  }

  private scheduleFlush(): void {
    if (!this.save || this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      void this.flush().catch(() => {})
    }, 1500)
    this.flushTimer.unref?.()
  }

  flush(): Promise<void> {
    if (!this.save) return Promise.resolve()
    const now = Date.now()
    const snapshot: RoamGraphCacheData = {
      wyMappings: pruneBucket(this.data.wyMappings, MAPPING_TTL_MS, now, 600),
      simiPlaylists: pruneBucket(this.data.simiPlaylists, GRAPH_TTL_MS, now),
      playlistIds: pruneBucket(this.data.playlistIds, GRAPH_TTL_MS, now),
      simiSongs: pruneBucket(this.data.simiSongs, GRAPH_TTL_MS, now),
      artistTops: pruneBucket(this.data.artistTops, GRAPH_TTL_MS, now, 200),
    }
    this.data = snapshot
    this.writeQueue = this.writeQueue.catch(() => {}).then(async () => {
      await this.save?.(snapshot)
    })
    return this.writeQueue
  }
}

export const createFileRoamGraphCache = async (filePath: string): Promise<RoamGraphCache> => {
  let parsed: Partial<RoamGraphCacheData> = emptyData()
  try {
    parsed = JSON.parse(await readFile(filePath, 'utf8')) as Partial<RoamGraphCacheData>
  } catch {
    // Missing or corrupt cache recovers cleanly
  }
  const save = async (next: RoamGraphCacheData) => {
    const temp = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`)
    await mkdir(dirname(filePath), { recursive: true })
    try {
      await writeFile(temp, JSON.stringify(next), 'utf8')
      await rename(temp, filePath)
    } catch (err) {
      await unlink(temp).catch(() => {})
      throw err
    }
  }
  return new RoamGraphCache(parsed, save)
}
