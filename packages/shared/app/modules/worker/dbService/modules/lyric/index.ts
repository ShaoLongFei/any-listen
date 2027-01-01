import { dbPrepareCache, getAccountDb, getCacheDB } from '../../db'
import { DB_CACHE_TTL_MS } from '../../tables'
import { ensureTrackStub, getTrackRowByKey, tryResolveCanonicalTrackId } from '../tracks'

interface UserLyricRow {
  track_key: string
  kind: 'edited' | 'downloaded'
  lyric: string
  tlyric: string | null
  rlyric: string | null
  awlyric: string | null
  updated_at: number
}

interface CachedLyricRow {
  track_key: string
  lyric: string
  tlyric: string | null
  rlyric: string | null
  awlyric: string | null
  updated_at: number
  last_access_at: number
}

const emptyLyricInfo = (): Koda.Music.LyricInfo => ({
  name: '',
  singer: '',
  interval: '',
  lyric: '',
})

const normalizeTrackKey = (id: string): string => tryResolveCanonicalTrackId(id) ?? id

const rowToLyricInfo = (
  trackKey: string,
  row: Pick<UserLyricRow, 'lyric' | 'tlyric' | 'rlyric' | 'awlyric'> | undefined
): Koda.Music.LyricInfo => {
  if (!row) return emptyLyricInfo()
  const trackRow = getTrackRowByKey(trackKey)
  return {
    name: trackRow?.name ?? '',
    singer: trackRow?.singer ?? '',
    interval: '',
    lyric: row.lyric,
    ...(row.tlyric != null ? { tlyric: row.tlyric } : {}),
    ...(row.rlyric != null ? { rlyric: row.rlyric } : {}),
    ...(row.awlyric != null ? { awlyric: row.awlyric } : {}),
  }
}

const isCachedLyricExpired = (lastAccessAt: number, now = Date.now()): boolean => {
  return lastAccessAt < now - DB_CACHE_TTL_MS
}

const queryUserLyric = (trackKey: string, kind: 'edited' | 'downloaded'): UserLyricRow | undefined => {
  return getAccountDb().get<UserLyricRow>(
    `SELECT "track_key", "kind", "lyric", "tlyric", "rlyric", "awlyric", "updated_at"
     FROM "user_lyrics"
     WHERE "account_id" = @account_id AND "track_key" = @track_key AND "kind" = @kind`,
    { track_key: trackKey, kind }
  )
}

const upsertUserLyric = (id: string, kind: 'edited' | 'downloaded', lyricInfo: Koda.Music.LyricInfo): void => {
  const now = Date.now()
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const trackKey = ensureTrackStub(
      id,
      {
        name: lyricInfo.name,
        singer: lyricInfo.singer,
        interval: lyricInfo.interval,
      },
      now
    )
    scoped.run(
      `INSERT INTO "user_lyrics" (
         "account_id", "track_key", "kind", "lyric", "tlyric", "rlyric", "awlyric", "updated_at"
       ) VALUES (
         @account_id, @track_key, @kind, @lyric, @tlyric, @rlyric, @awlyric, @updated_at
       )
       ON CONFLICT("account_id", "track_key", "kind") DO UPDATE SET
         "lyric" = excluded."lyric",
         "tlyric" = excluded."tlyric",
         "rlyric" = excluded."rlyric",
         "awlyric" = excluded."awlyric",
         "updated_at" = excluded."updated_at"`,
      {
        track_key: trackKey,
        kind,
        lyric: lyricInfo.lyric,
        tlyric: lyricInfo.tlyric ?? null,
        rlyric: lyricInfo.rlyric ?? null,
        awlyric: lyricInfo.awlyric ?? null,
        updated_at: now,
      }
    )
  })
}

const queryCachedLyric = (trackKey: string): CachedLyricRow | undefined => {
  return dbPrepareCache<[string], CachedLyricRow>(
    `SELECT "track_key", "lyric", "tlyric", "rlyric", "awlyric", "updated_at", "last_access_at"
     FROM "cached_lyrics"
     WHERE "track_key" = ?`
  ).get(trackKey)
}

export const pruneExpiredRawLyrics = (now = Date.now()): void => {
  const cutoff = now - DB_CACHE_TTL_MS
  dbPrepareCache<[number], unknown>('DELETE FROM "cached_lyrics" WHERE "last_access_at" < ?').run(cutoff)
}

export const clearRawLyric = (): void => {
  dbPrepareCache<[], unknown>('DELETE FROM "cached_lyrics"').run()
}

/**
 * Resolves player lyric in priority order: edited (app.db) > downloaded (app.db) > raw (cache.db).
 */
export const getPlayerLyric = (id: string): Koda.Music.LyricInfo => {
  const trackKey = normalizeTrackKey(id)
  const editedRow = queryUserLyric(trackKey, 'edited')
  const downloadedRow = queryUserLyric(trackKey, 'downloaded')
  let rawRow = queryCachedLyric(trackKey)

  if (rawRow && isCachedLyricExpired(rawRow.last_access_at)) {
    dbPrepareCache<[string], unknown>('DELETE FROM "cached_lyrics" WHERE "track_key" = ?').run(trackKey)
    rawRow = undefined
  }

  const editedInfo = rowToLyricInfo(trackKey, editedRow)
  const downloadedInfo = rowToLyricInfo(trackKey, downloadedRow)
  const rawInfo = rowToLyricInfo(trackKey, rawRow)

  const baseRaw = rawInfo.lyric ? rawInfo : downloadedInfo
  if (editedInfo.lyric) {
    return {
      ...editedInfo,
      rawlrcInfo: {
        lyric: baseRaw.lyric,
        tlyric: baseRaw.tlyric,
        rlyric: baseRaw.rlyric,
        awlyric: baseRaw.awlyric,
      },
    }
  }
  if (downloadedInfo.lyric) {
    return downloadedInfo
  }
  return rawInfo
}

export const getRawLyric = (id: string): Koda.Music.LyricInfo => {
  const trackKey = normalizeTrackKey(id)
  const row = queryCachedLyric(trackKey)
  if (!row) return emptyLyricInfo()
  if (isCachedLyricExpired(row.last_access_at)) {
    dbPrepareCache<[string], unknown>('DELETE FROM "cached_lyrics" WHERE "track_key" = ?').run(trackKey)
    return emptyLyricInfo()
  }
  return rowToLyricInfo(trackKey, row)
}

export const rawLyricSave = (id: string, lyricInfo: Koda.Music.LyricInfo): void => {
  const trackKey = normalizeTrackKey(id)
  const now = Date.now()
  dbPrepareCache<
    {
      track_key: string
      lyric: string
      tlyric: string | null
      rlyric: string | null
      awlyric: string | null
      updated_at: number
      last_access_at: number
    },
    unknown
  >(
    `INSERT INTO "cached_lyrics" (
       "track_key", "lyric", "tlyric", "rlyric", "awlyric", "updated_at", "last_access_at"
     ) VALUES (
       @track_key, @lyric, @tlyric, @rlyric, @awlyric, @updated_at, @last_access_at
     )
     ON CONFLICT("track_key") DO UPDATE SET
       "lyric" = excluded."lyric",
       "tlyric" = excluded."tlyric",
       "rlyric" = excluded."rlyric",
       "awlyric" = excluded."awlyric",
       "updated_at" = excluded."updated_at",
       "last_access_at" = excluded."last_access_at"`
  ).run({
    track_key: trackKey,
    lyric: lyricInfo.lyric,
    tlyric: lyricInfo.tlyric ?? null,
    rlyric: lyricInfo.rlyric ?? null,
    awlyric: lyricInfo.awlyric ?? null,
    updated_at: now,
    last_access_at: now,
  })
}

export const rawLyricRemove = (ids: string[]): void => {
  if (!ids.length) return
  const del = dbPrepareCache<[string], unknown>('DELETE FROM "cached_lyrics" WHERE "track_key" = ?')
  getCacheDB().transaction(() => {
    for (const id of ids) {
      del.run(normalizeTrackKey(id))
    }
  })()
}

export const rawLyricClear = (): void => {
  clearRawLyric()
}

export const rawLyricCount = (): number => {
  pruneExpiredRawLyrics()
  const row = dbPrepareCache<[], { count: number }>('SELECT COUNT(*) AS count FROM "cached_lyrics"').get()
  return row?.count ?? 0
}

export const getEditedLyric = (id: string): Koda.Music.LyricInfo => {
  const trackKey = normalizeTrackKey(id)
  return rowToLyricInfo(trackKey, queryUserLyric(trackKey, 'edited'))
}

export const editedLyricSave = (id: string, lyricInfo: Koda.Music.LyricInfo): void => {
  upsertUserLyric(id, 'edited', lyricInfo)
}

export const editedLyricRemove = (ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    for (const id of ids) {
      scoped.run(
        `DELETE FROM "user_lyrics"
         WHERE "account_id" = @account_id AND "track_key" = @track_key AND "kind" = 'edited'`,
        { track_key: normalizeTrackKey(id) }
      )
    }
  })
}

export const editedLyricUpdate = (id: string, lyricInfo: Koda.Music.LyricInfo): void => {
  const trackKey = normalizeTrackKey(id)
  const now = Date.now()
  const res = getAccountDb().run(
    `UPDATE "user_lyrics"
     SET "lyric" = @lyric,
         "tlyric" = @tlyric,
         "rlyric" = @rlyric,
         "awlyric" = @awlyric,
         "updated_at" = @updated_at
     WHERE "account_id" = @account_id AND "track_key" = @track_key AND "kind" = 'edited'`,
    {
      track_key: trackKey,
      lyric: lyricInfo.lyric,
      tlyric: lyricInfo.tlyric ?? null,
      rlyric: lyricInfo.rlyric ?? null,
      awlyric: lyricInfo.awlyric ?? null,
      updated_at: now,
    }
  )
  if (res.changes === 0) {
    upsertUserLyric(id, 'edited', lyricInfo)
  }
}

export const editedLyricClear = (): void => {
  getAccountDb().run(
    `DELETE FROM "user_lyrics" WHERE "account_id" = @account_id AND "kind" = 'edited'`
  )
}

export const editedLyricUpdateAddAndUpdate = (id: string, lyricInfo: Koda.Music.LyricInfo): void => {
  upsertUserLyric(id, 'edited', lyricInfo)
}

export const editedLyricCount = (): number => {
  const row = getAccountDb().get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM "user_lyrics"
     WHERE "account_id" = @account_id AND "kind" = 'edited'`
  )
  return row?.count ?? 0
}

export const saveDownloadedLyric = (id: string, lyricInfo: Koda.Music.LyricInfo): void => {
  upsertUserLyric(id, 'downloaded', lyricInfo)
}

export const deleteDownloadedLyric = (id: string): void => {
  getAccountDb().run(
    `DELETE FROM "user_lyrics"
     WHERE "account_id" = @account_id AND "track_key" = @track_key AND "kind" = 'downloaded'`,
    { track_key: normalizeTrackKey(id) }
  )
}
