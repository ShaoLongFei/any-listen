import { QUALITYS } from '@koda/common/constants'

import { dbPrepareCache, getCacheDB } from '../../db'
import { DB_CACHE_TTL_MS } from '../../tables'
import { tryResolveCanonicalTrackId } from '../tracks'

export interface MusicUrlInfo {
  id: string
  url: string
  time?: number
  expiresAt?: number | null
}

interface MusicUrlCacheRow {
  track_key: string
  quality: string
  url: string
  expires_at: number | null
  updated_at: number
}

const KNOWN_QUALITIES = new Set<string>(QUALITYS)

const parseMusicUrlKey = (rawId: string): { trackKey: string; quality: string } => {
  const trimmed = rawId.trim()
  const lastSep = trimmed.lastIndexOf('_')
  if (lastSep > 0 && lastSep < trimmed.length - 1) {
    const suffix = trimmed.slice(lastSep + 1)
    if (KNOWN_QUALITIES.has(suffix)) {
      const prefix = trimmed.slice(0, lastSep).replace(/_+$/, '')
      return {
        trackKey: tryResolveCanonicalTrackId(prefix) ?? prefix,
        quality: suffix,
      }
    }
  }
  return {
    trackKey: tryResolveCanonicalTrackId(trimmed) ?? trimmed,
    quality: 'default',
  }
}

export const pruneExpiredMusicUrls = (now = Date.now()): void => {
  const cutoff = now - DB_CACHE_TTL_MS
  dbPrepareCache<[number], unknown>('DELETE FROM "music_url_cache" WHERE "updated_at" < ?').run(cutoff)
  dbPrepareCache<[number], unknown>(
    'DELETE FROM "music_url_cache" WHERE "expires_at" IS NOT NULL AND "expires_at" < ?'
  ).run(now)
}

export const getMusicUrl = (id: string): string | null => {
  const { trackKey, quality } = parseMusicUrlKey(id)
  const row = dbPrepareCache<[string, string], MusicUrlCacheRow>(
    `SELECT "track_key", "quality", "url", "expires_at", "updated_at"
     FROM "music_url_cache"
     WHERE "track_key" = ? AND "quality" = ?`
  ).get(trackKey, quality)
  if (!row) return null
  const now = Date.now()
  if (row.updated_at < now - DB_CACHE_TTL_MS || (row.expires_at != null && row.expires_at < now)) {
    dbPrepareCache<[string, string], unknown>(
      'DELETE FROM "music_url_cache" WHERE "track_key" = ? AND "quality" = ?'
    ).run(trackKey, quality)
    return null
  }
  return row.url
}

export const musicUrlSave = (urlInfos: MusicUrlInfo[]): void => {
  if (!urlInfos.length) return
  const now = Date.now()
  const upsert = dbPrepareCache<
    { track_key: string; quality: string; url: string; expires_at: number | null; updated_at: number },
    unknown
  >(
    `INSERT INTO "music_url_cache" ("track_key", "quality", "url", "expires_at", "updated_at")
     VALUES (@track_key, @quality, @url, @expires_at, @updated_at)
     ON CONFLICT("track_key", "quality") DO UPDATE SET
       "url" = excluded."url",
       "expires_at" = excluded."expires_at",
       "updated_at" = excluded."updated_at"`
  )
  getCacheDB().transaction(() => {
    for (const info of urlInfos) {
      const { trackKey, quality } = parseMusicUrlKey(info.id)
      upsert.run({
        track_key: trackKey,
        quality,
        url: info.url,
        expires_at: info.expiresAt ?? null,
        updated_at: info.time ?? now,
      })
    }
  })()
}

export const musicUrlRemove = (ids: string[]): void => {
  if (!ids.length) return
  const del = dbPrepareCache<[string, string], unknown>(
    'DELETE FROM "music_url_cache" WHERE "track_key" = ? AND "quality" = ?'
  )
  getCacheDB().transaction(() => {
    for (const id of ids) {
      const { trackKey, quality } = parseMusicUrlKey(id)
      del.run(trackKey, quality)
    }
  })()
}

export const musicUrlClear = (): void => {
  dbPrepareCache<[], unknown>('DELETE FROM "music_url_cache"').run()
}

export const musicUrlCount = (): number => {
  pruneExpiredMusicUrls()
  const row = dbPrepareCache<[], { count: number }>('SELECT COUNT(*) AS count FROM "music_url_cache"').get()
  return row?.count ?? 0
}
