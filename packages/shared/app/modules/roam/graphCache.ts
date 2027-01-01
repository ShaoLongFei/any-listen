import { readFile } from 'node:fs/promises'

import { writeJsonAtomic } from '@koda/nodejs/atomicJson'

import type { RoamGraphCacheKind, RoamGraphCacheRow } from '../worker/dbService/modules/cache_stores'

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
  tracks: Koda.Music.MusicInfoOnline[]
  updatedAt: number
}

export interface CachedArtistTop {
  tracks: Koda.Music.MusicInfoOnline[]
  updatedAt: number
}

export interface RoamGraphCacheData {
  wyMappings: Record<string, CachedWyMapping>
  simiPlaylists: Record<string, CachedSimiPlaylists>
  playlistIds: Record<string, CachedPlaylistIds>
  simiSongs: Record<string, CachedSimiSongs>
  artistTops: Record<string, CachedArtistTop>
}

export interface RoamGraphDbAdapter {
  loadAll: (now?: number) => Promise<RoamGraphCacheRow[]> | RoamGraphCacheRow[]
  upsert: (row: RoamGraphCacheRow) => Promise<void> | void
  pruneExpired?: (now?: number) => Promise<number> | number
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

const buildDbKey = (kind: RoamGraphCacheKind, key: string): string => `${kind}:${key}`

const extractRawKey = (kind: RoamGraphCacheKind, dbKey: string): string => {
  const prefix = `${kind}:`
  return dbKey.startsWith(prefix) ? dbKey.slice(prefix.length) : dbKey
}

export class RoamGraphCache {
  private data: RoamGraphCacheData
  private readonly save?: (data: RoamGraphCacheData) => void | Promise<void>
  private readonly db?: RoamGraphDbAdapter
  private writeQueue: Promise<void> = Promise.resolve()
  private flushTimer: NodeJS.Timeout | null = null

  constructor(
    data?: Partial<RoamGraphCacheData>,
    save?: (data: RoamGraphCacheData) => void | Promise<void>,
    db?: RoamGraphDbAdapter
  ) {
    this.save = save
    this.db = db
    const now = Date.now()
    this.data = {
      wyMappings: pruneBucket(data?.wyMappings ?? {}, MAPPING_TTL_MS, now, 600),
      simiPlaylists: pruneBucket(data?.simiPlaylists ?? {}, GRAPH_TTL_MS, now),
      playlistIds: pruneBucket(data?.playlistIds ?? {}, GRAPH_TTL_MS, now),
      simiSongs: pruneBucket(data?.simiSongs ?? {}, GRAPH_TTL_MS, now),
      artistTops: pruneBucket(data?.artistTops ?? {}, GRAPH_TTL_MS, now, 200),
    }
  }

  private persistDbRow(kind: RoamGraphCacheKind, key: string, payload: unknown, ttlMs: number, now: number): void {
    if (!this.db) {
      this.scheduleFlush()
      return
    }
    const row: RoamGraphCacheRow = {
      cache_key: buildDbKey(kind, key),
      kind,
      payload_json: JSON.stringify(payload),
      expires_at: now + ttlMs,
      updated_at: now,
    }
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        await this.db?.upsert(row)
      })
    void this.writeQueue.catch(() => {})
  }

  getWyMapping(fingerprint: string, now = Date.now()): CachedWyMapping | null {
    const entry = this.data.wyMappings[fingerprint]
    if (!entry || now - entry.updatedAt >= MAPPING_TTL_MS) return null
    return entry
  }

  setWyMapping(fingerprint: string, value: Omit<CachedWyMapping, 'updatedAt'>): void {
    const now = Date.now()
    const entry: CachedWyMapping = { ...value, updatedAt: now }
    this.data.wyMappings[fingerprint] = entry
    this.persistDbRow('wy_map', fingerprint, entry, MAPPING_TTL_MS, now)
  }

  getSimiPlaylists(wySongId: string, now = Date.now()): CachedSimiPlaylists | null {
    const entry = this.data.simiPlaylists[wySongId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setSimiPlaylists(wySongId: string, playlists: CachedSimiPlaylists['playlists']): void {
    const now = Date.now()
    const entry: CachedSimiPlaylists = { playlists, updatedAt: now }
    this.data.simiPlaylists[wySongId] = entry
    this.persistDbRow('simi_playlists', wySongId, entry, GRAPH_TTL_MS, now)
  }

  getPlaylistIds(playlistId: string, now = Date.now()): CachedPlaylistIds | null {
    const entry = this.data.playlistIds[playlistId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setPlaylistIds(playlistId: string, value: Omit<CachedPlaylistIds, 'updatedAt'>): void {
    const now = Date.now()
    const entry: CachedPlaylistIds = { ...value, updatedAt: now }
    this.data.playlistIds[playlistId] = entry
    this.persistDbRow('playlist_ids', playlistId, entry, GRAPH_TTL_MS, now)
  }

  getSimiSongs(wySongId: string, now = Date.now()): CachedSimiSongs | null {
    const entry = this.data.simiSongs[wySongId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setSimiSongs(wySongId: string, tracks: Koda.Music.MusicInfoOnline[]): void {
    const now = Date.now()
    const entry: CachedSimiSongs = { tracks, updatedAt: now }
    this.data.simiSongs[wySongId] = entry
    this.persistDbRow('simi_songs', wySongId, entry, GRAPH_TTL_MS, now)
  }

  getArtistTop(wyArtistId: string, now = Date.now()): CachedArtistTop | null {
    const entry = this.data.artistTops[wyArtistId]
    if (!entry || now - entry.updatedAt >= GRAPH_TTL_MS) return null
    return entry
  }

  setArtistTop(wyArtistId: string, tracks: Koda.Music.MusicInfoOnline[]): void {
    const now = Date.now()
    const entry: CachedArtistTop = { tracks, updatedAt: now }
    this.data.artistTops[wyArtistId] = entry
    this.persistDbRow('artist_top', wyArtistId, entry, GRAPH_TTL_MS, now)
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
    if (this.db) {
      return this.writeQueue.then(async () => {
        await this.db?.pruneExpired?.(Date.now())
      })
    }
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
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        await this.save?.(snapshot)
      })
    return this.writeQueue
  }
}

/** SQLite `cache.db`-backed roam graph cache (incremental O(1) upserts, no JSON file). */
export const createDbRoamGraphCache = async (db: RoamGraphDbAdapter): Promise<RoamGraphCache> => {
  const data = emptyData()
  try {
    const rows = await Promise.resolve(db.loadAll(Date.now()))
    for (const row of rows) {
      const key = extractRawKey(row.kind, row.cache_key)
      try {
        const parsed = JSON.parse(row.payload_json) as unknown
        if (!parsed || typeof parsed !== 'object') continue
        switch (row.kind) {
          case 'wy_map':
            data.wyMappings[key] = parsed as CachedWyMapping
            break
          case 'simi_playlists':
            data.simiPlaylists[key] = parsed as CachedSimiPlaylists
            break
          case 'playlist_ids':
            data.playlistIds[key] = parsed as CachedPlaylistIds
            break
          case 'simi_songs':
            data.simiSongs[key] = parsed as CachedSimiSongs
            break
          case 'artist_top':
            data.artistTops[key] = parsed as CachedArtistTop
            break
        }
      } catch {
        // Skip corrupt row
      }
    }
  } catch {
    // Fresh cache.db starts empty
  }
  return new RoamGraphCache(data, undefined, db)
}

export const createFileRoamGraphCache = async (filePath: string): Promise<RoamGraphCache> => {
  let parsed: Partial<RoamGraphCacheData> = emptyData()
  try {
    parsed = JSON.parse(await readFile(filePath, 'utf8')) as Partial<RoamGraphCacheData>
  } catch {
    // Missing or corrupt cache recovers cleanly
  }
  return new RoamGraphCache(parsed, (next) => writeJsonAtomic(filePath, next))
}
