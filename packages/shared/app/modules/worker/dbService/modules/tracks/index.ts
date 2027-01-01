import {
  buildTrackIdFromMusicInfo,
  canonicalizeTrackId,
  isKnownPlatformId,
  parseTrackId,
  type PlatformId,
  type PlatformTrackRef,
  type TrackId,
} from '@koda/common/trackId'
import { parseIntervalToMs } from '@koda/common/trackNormalizer'
import {
  musicInfoToTrack,
  trackToMusicInfo,
  type LegacyTrackMappingOptions,
  type Track,
  type TrackQualityInfo,
} from '@koda/domain/track'

import { dbPrepare, getDB, markAppDbMutated } from '../../db'

export interface TrackRow {
  track_key: string
  platform: PlatformId
  platform_ref_json: string
  name: string
  singer: string
  album_name: string
  duration_ms: number | null
  cover_url: string | null
  year: number | null
  track_no: number | null
  disc_no: number | null
  qualities_json: string
  is_preview: number
  created_at: number
  updated_at: number
}

const UPSERT_TRACK_SQL = `
  INSERT INTO "tracks" (
    "track_key", "platform", "platform_ref_json", "name", "singer", "album_name",
    "duration_ms", "cover_url", "year", "track_no", "disc_no",
    "qualities_json", "is_preview", "created_at", "updated_at"
  ) VALUES (
    @track_key, @platform, @platform_ref_json, @name, @singer, @album_name,
    @duration_ms, @cover_url, @year, @track_no, @disc_no,
    @qualities_json, @is_preview, @created_at, @updated_at
  )
  ON CONFLICT("track_key") DO UPDATE SET
    "platform_ref_json" = CASE
      WHEN length(excluded."platform_ref_json") >= length("tracks"."platform_ref_json")
        THEN excluded."platform_ref_json"
      ELSE "tracks"."platform_ref_json"
    END,
    "name" = CASE WHEN excluded."name" <> '' THEN excluded."name" ELSE "tracks"."name" END,
    "singer" = CASE WHEN excluded."singer" <> '' THEN excluded."singer" ELSE "tracks"."singer" END,
    "album_name" = CASE WHEN excluded."album_name" <> '' THEN excluded."album_name" ELSE "tracks"."album_name" END,
    "duration_ms" = COALESCE(excluded."duration_ms", "tracks"."duration_ms"),
    "cover_url" = COALESCE(NULLIF(excluded."cover_url", ''), "tracks"."cover_url"),
    "year" = COALESCE(excluded."year", "tracks"."year"),
    "track_no" = COALESCE(excluded."track_no", "tracks"."track_no"),
    "disc_no" = COALESCE(excluded."disc_no", "tracks"."disc_no"),
    "qualities_json" = CASE
      WHEN excluded."qualities_json" <> '{}' THEN excluded."qualities_json"
      ELSE "tracks"."qualities_json"
    END,
    "is_preview" = excluded."is_preview",
    "updated_at" = excluded."updated_at"
`

const INSERT_STUB_SQL = `
  INSERT OR IGNORE INTO "tracks" (
    "track_key", "platform", "platform_ref_json", "name", "singer", "album_name",
    "duration_ms", "cover_url", "year", "track_no", "disc_no",
    "qualities_json", "is_preview", "created_at", "updated_at"
  ) VALUES (
    @track_key, @platform, @platform_ref_json, @name, @singer, @album_name,
    @duration_ms, @cover_url, NULL, NULL, NULL,
    '{}', 0, @created_at, @updated_at
  )
`

const buildMinimalRef = (platform: PlatformId, nativeId: string, parsed?: ReturnType<typeof parseTrackId>): PlatformTrackRef => {
  switch (platform) {
    case 'wy':
      return { platform: 'wy', songId: nativeId }
    case 'tx':
      return { platform: 'tx', songMid: nativeId }
    case 'kg':
      return {
        platform: 'kg',
        ...(parsed?.audioId ? { audioId: parsed.audioId } : {}),
        ...(parsed?.fileHash ? { fileHash: parsed.fileHash } : {}),
      }
    case 'kw':
      return { platform: 'kw', songId: nativeId }
    case 'mg':
      return { platform: 'mg', songId: nativeId }
  }
}

export const resolveCanonicalTrackId = (rawId: string, platformHint?: string | null): TrackId => {
  return canonicalizeTrackId(rawId, platformHint)
}

export const tryResolveCanonicalTrackId = (rawId: string, platformHint?: string | null): TrackId | null => {
  try {
    return canonicalizeTrackId(rawId, platformHint)
  } catch {
    return null
  }
}

export const trackToRow = (track: Track, now = Date.now()): TrackRow => ({
  track_key: track.id,
  platform: track.ref.platform,
  platform_ref_json: JSON.stringify(track.ref),
  name: track.name,
  singer: track.singer,
  album_name: track.albumName,
  duration_ms: track.durationMs,
  cover_url: track.coverUrl,
  year: track.year ?? null,
  track_no: track.trackNo ?? null,
  disc_no: track.discNo ?? null,
  qualities_json: JSON.stringify(track.qualities),
  is_preview: track.isPreview ? 1 : 0,
  created_at: now,
  updated_at: now,
})

export const rowToTrack = (row: TrackRow): Track => {
  let ref: PlatformTrackRef
  try {
    ref = JSON.parse(row.platform_ref_json) as PlatformTrackRef
  } catch {
    const parsed = parseTrackId(row.track_key)
    ref = buildMinimalRef(row.platform, parsed?.nativeId ?? row.track_key, parsed)
  }
  let qualities: Partial<Record<Track['qualities'] extends Readonly<Partial<Record<infer Q, TrackQualityInfo>>> ? Q : never, TrackQualityInfo>> = {}
  try {
    const parsed = JSON.parse(row.qualities_json) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      qualities = parsed as typeof qualities
    }
  } catch {
    qualities = {}
  }
  return {
    id: row.track_key,
    ref,
    name: row.name,
    singer: row.singer,
    albumName: row.album_name,
    durationMs: row.duration_ms,
    coverUrl: row.cover_url,
    ...(row.year != null ? { year: row.year } : {}),
    ...(row.track_no != null ? { trackNo: row.track_no } : {}),
    ...(row.disc_no != null ? { discNo: row.disc_no } : {}),
    qualities,
    ...(row.is_preview === 1 ? { isPreview: true } : {}),
  }
}

export const rowToMusicInfo = (row: TrackRow, options: LegacyTrackMappingOptions = {}): Koda.Music.MusicInfo => {
  return trackToMusicInfo(rowToTrack(row), {
    createTime: options.createTime ?? row.created_at,
    updateTime: options.updateTime ?? row.updated_at,
    posTime: options.posTime ?? 0,
  })
}

export const upsertTrack = (track: Track, now = Date.now()): TrackId => {
  const row = trackToRow(track, now)
  dbPrepare<TrackRow, unknown>(UPSERT_TRACK_SQL).run(row)
  markAppDbMutated()
  return track.id
}

export const upsertTrackFromMusicInfo = (musicInfo: Koda.Music.MusicInfo, now = Date.now()): TrackId => {
  const track = musicInfoToTrack(musicInfo)
  return upsertTrack(track, now)
}

export const upsertTracksFromMusicInfo = (musicInfos: ReadonlyArray<Koda.Music.MusicInfo>, now = Date.now()): TrackId[] => {
  if (musicInfos.length === 0) return []
  const stmt = dbPrepare<TrackRow, unknown>(UPSERT_TRACK_SQL)
  const keys: TrackId[] = []
  getDB().transaction(() => {
    for (const info of musicInfos) {
      const track = musicInfoToTrack(info)
      stmt.run(trackToRow(track, now))
      keys.push(track.id)
    }
  })()
  markAppDbMutated()
  return keys
}

export const ensureTrackStub = (
  rawTrackKey: string,
  fallback?: {
    source?: string | null
    name?: string | null
    singer?: string | null
    albumName?: string | null
    interval?: string | null
    coverUrl?: string | null
  },
  now = Date.now()
): TrackId => {
  const trackKey = canonicalizeTrackId(rawTrackKey, fallback?.source)
  const parsed = parseTrackId(trackKey)
  const platformCandidate = (parsed?.platform ?? fallback?.source ?? '').trim().toLowerCase()
  if (!isKnownPlatformId(platformCandidate)) {
    throw new Error(`Unsupported platform for track stub: "${rawTrackKey}" (resolved platform: "${platformCandidate}")`)
  }
  const ref = buildMinimalRef(platformCandidate, parsed?.nativeId ?? trackKey, parsed)
  const result = dbPrepare<
    {
      track_key: string
      platform: PlatformId
      platform_ref_json: string
      name: string
      singer: string
      album_name: string
      duration_ms: number | null
      cover_url: string | null
      created_at: number
      updated_at: number
    },
    unknown
  >(INSERT_STUB_SQL).run({
    track_key: trackKey,
    platform: platformCandidate,
    platform_ref_json: JSON.stringify(ref),
    name: fallback?.name ?? '',
    singer: fallback?.singer ?? '',
    album_name: fallback?.albumName ?? '',
    duration_ms: parseIntervalToMs(fallback?.interval),
    cover_url: fallback?.coverUrl ?? null,
    created_at: now,
    updated_at: now,
  })
  if (result.changes > 0) markAppDbMutated()
  return trackKey
}

export const getTrackRowByKey = (trackKey: string): TrackRow | undefined => {
  return dbPrepare<[string], TrackRow>('SELECT * FROM "tracks" WHERE "track_key" = ?').get(trackKey)
}

export const getTrackByKey = (trackKey: string): Track | null => {
  const row = getTrackRowByKey(trackKey)
  return row ? rowToTrack(row) : null
}

export const getTracksByKeys = (trackKeys: ReadonlyArray<string>): Record<TrackId, Track> => {
  const unique = Array.from(new Set(trackKeys))
  const out: Record<TrackId, Track> = {}
  if (unique.length === 0) return out
  const select = dbPrepare<[string], TrackRow>('SELECT * FROM "tracks" WHERE "track_key" = ?')
  for (const key of unique) {
    const row = select.get(key)
    if (row) out[key] = rowToTrack(row)
  }
  return out
}

export const updateTrackCoverUrl = (trackKey: string, coverUrl: string, now = Date.now()): boolean => {
  const res = dbPrepare<{ track_key: string; cover_url: string; updated_at: number }, unknown>(
    `UPDATE "tracks" SET "cover_url" = @cover_url, "updated_at" = @updated_at WHERE "track_key" = @track_key`
  ).run({ track_key: trackKey, cover_url: coverUrl, updated_at: now })
  if (res.changes > 0) markAppDbMutated()
  return res.changes > 0
}

/**
 * Low-frequency offline GC for the shared `tracks` master table.
 * Removes ONLY rows with zero references across all 9 referencing tables.
 */
export const gcOrphanTracks = (): number => {
  const res = dbPrepare<[], unknown>(`
    DELETE FROM "tracks"
    WHERE NOT EXISTS (SELECT 1 FROM "playlist_tracks" pt WHERE pt."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "queue_items" qi WHERE qi."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "player_state" ps WHERE ps."current_track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "play_history" ph WHERE ph."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "user_lyrics" ul WHERE ul."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "downloaded_tracks" dt WHERE dt."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "download_collection_tracks" dct WHERE dct."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "download_tasks" dtk WHERE dtk."track_key" = "tracks"."track_key")
      AND NOT EXISTS (SELECT 1 FROM "track_play_stats_monthly" ms WHERE ms."track_key" = "tracks"."track_key")
  `).run()
  if (res.changes > 0) markAppDbMutated()
  return res.changes
}

export const resolveMusicInfoTrackKey = (musicInfo: Koda.Music.MusicInfo): TrackId => {
  return buildTrackIdFromMusicInfo(musicInfo)
}
