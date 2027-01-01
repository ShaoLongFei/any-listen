import { LIST_IDS } from '@koda/common/constants'

import {
  emptyRoamProfile,
  type RoamArtistAffinity,
  type RoamDislikeRule,
  type RoamFeedbackEvent,
  type RoamFeedbackType,
  type RoamProfileData,
  type RoamRecentEntry,
  type RoamSeedSnapshot,
  type RoamTagWeight,
} from '../../../../roam/types'
import { getAccountDb } from '../../db'
import { queryDislikeRules } from '../dislike_list'
import { queryTopPlayedTracks } from '../play_count'
import { getTrackRowByKey, rowToMusicInfo, tryResolveCanonicalTrackId, type TrackRow } from '../tracks'

interface RoamEventRow {
  id: number
  fingerprint: string
  track_key: string
  event_type: RoamFeedbackType
  listen_ratio: number
  tags_json: string | null
  created_at: number
}

interface RoamWeightRow {
  kind: 'tag' | 'artist' | 'recent' | 'cold_tag'
  item_key: string
  score: number
  extra_json: string | null
  updated_at: number
}

const MAX_ROAM_EVENTS = 400
const MAX_RECENT_PLAYED = 200

const parseTagsJson = (raw: string | null): string[] | undefined => {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      const tags = parsed.filter((t): t is string => typeof t === 'string')
      return tags.length > 0 ? tags : undefined
    }
  } catch {
    // Ignore corrupt JSON
  }
  return undefined
}

const parseExtraObject = (raw: string | null): Record<string, unknown> => {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export const recordRoamEvent = (event: RoamFeedbackEvent): void => {
  const scoped = getAccountDb()
  const trackKey = tryResolveCanonicalTrackId(event.musicId, event.source) ?? `${event.source}:${event.musicId}`
  scoped.transaction(() => {
    scoped.run(
      `INSERT INTO "roam_events" (
         "account_id", "fingerprint", "track_key", "event_type", "listen_ratio", "tags_json", "created_at"
       ) VALUES (
         @account_id, @fingerprint, @track_key, @event_type, @listen_ratio, @tags_json, @created_at
       )`,
      {
        fingerprint: event.fingerprint,
        track_key: trackKey,
        event_type: event.event,
        listen_ratio: event.ratio,
        tags_json: event.tags && event.tags.length > 0 ? JSON.stringify(event.tags) : null,
        created_at: event.ts || Date.now(),
      }
    )
    scoped.run(
      `DELETE FROM "roam_events"
       WHERE "account_id" = @account_id
         AND "id" NOT IN (
           SELECT "id" FROM "roam_events"
           WHERE "account_id" = @account_id
           ORDER BY "created_at" DESC, "id" DESC
           LIMIT @limit
         )`,
      { limit: MAX_ROAM_EVENTS }
    )
  })
}

export const upsertRoamWeight = (
  kind: 'tag' | 'artist' | 'recent' | 'cold_tag',
  itemKey: string,
  score: number,
  extra?: Record<string, unknown> | null,
  updatedAt = Date.now()
): void => {
  getAccountDb().run(
    `INSERT INTO "roam_weights" ("account_id", "kind", "item_key", "score", "extra_json", "updated_at")
     VALUES (@account_id, @kind, @item_key, @score, @extra_json, @updated_at)
     ON CONFLICT("account_id", "kind", "item_key") DO UPDATE SET
       "score" = excluded."score",
       "extra_json" = excluded."extra_json",
       "updated_at" = excluded."updated_at"`,
    {
      kind,
      item_key: itemKey,
      score,
      extra_json: extra ? JSON.stringify(extra) : null,
      updated_at: updatedAt,
    }
  )
}

export const getRoamProfile = (): RoamProfileData => {
  const scoped = getAccountDb()
  const eventRows = scoped.all<RoamEventRow>(
    `SELECT "id", "fingerprint", "track_key", "event_type", "listen_ratio", "tags_json", "created_at"
     FROM "roam_events"
     WHERE "account_id" = @account_id
     ORDER BY "created_at" ASC, "id" ASC
     LIMIT @limit`,
    { limit: MAX_ROAM_EVENTS }
  )

  const events: RoamFeedbackEvent[] = eventRows.map((row) => {
    const trackRow = getTrackRowByKey(row.track_key)
    const colonIdx = row.track_key.indexOf(':')
    const source = trackRow?.platform ?? (colonIdx > 0 ? row.track_key.slice(0, colonIdx) : '')
    const musicId = colonIdx > 0 ? row.track_key.slice(colonIdx + 1) : row.track_key
    const tags = parseTagsJson(row.tags_json)
    return {
      fingerprint: row.fingerprint,
      name: trackRow?.name ?? '',
      singer: trackRow?.singer ?? '',
      musicId,
      source,
      event: row.event_type,
      ratio: row.listen_ratio,
      ts: row.created_at,
      ...(tags ? { tags } : {}),
    }
  })

  const weightRows = scoped.all<RoamWeightRow>(
    `SELECT "kind", "item_key", "score", "extra_json", "updated_at"
     FROM "roam_weights"
     WHERE "account_id" = @account_id
     ORDER BY "updated_at" DESC`
  )

  const tagWeights: Record<string, RoamTagWeight> = {}
  const artistAffinity: Record<string, RoamArtistAffinity> = {}
  const recentPlayed: RoamRecentEntry[] = []
  const preferredColdTags: string[] = []

  for (const row of weightRows) {
    switch (row.kind) {
      case 'tag':
        tagWeights[row.item_key] = { score: row.score, updatedAt: row.updated_at }
        break
      case 'artist': {
        const extra = parseExtraObject(row.extra_json)
        artistAffinity[row.item_key] = {
          score: row.score,
          updatedAt: row.updated_at,
          ...(typeof extra.wyArtistId === 'string' ? { wyArtistId: extra.wyArtistId } : {}),
        }
        break
      }
      case 'recent':
        recentPlayed.push({ fingerprint: row.item_key, ts: row.updated_at })
        break
      case 'cold_tag':
        preferredColdTags.push(row.item_key)
        break
    }
  }

  recentPlayed.sort((a, b) => a.ts - b.ts)

  return {
    ...emptyRoamProfile(),
    events,
    tagWeights,
    artistAffinity,
    recentPlayed,
    preferredColdTags,
  }
}

export const saveRoamProfile = (profile: RoamProfileData): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run('DELETE FROM "roam_events" WHERE "account_id" = @account_id')
    const boundedEvents = profile.events.slice(-MAX_ROAM_EVENTS)
    for (const ev of boundedEvents) {
      const trackKey = tryResolveCanonicalTrackId(ev.musicId, ev.source) ?? `${ev.source}:${ev.musicId}`
      scoped.run(
        `INSERT INTO "roam_events" (
           "account_id", "fingerprint", "track_key", "event_type", "listen_ratio", "tags_json", "created_at"
         ) VALUES (
           @account_id, @fingerprint, @track_key, @event_type, @listen_ratio, @tags_json, @created_at
         )`,
        {
          fingerprint: ev.fingerprint,
          track_key: trackKey,
          event_type: ev.event,
          listen_ratio: ev.ratio,
          tags_json: ev.tags && ev.tags.length > 0 ? JSON.stringify(ev.tags) : null,
          created_at: ev.ts || now,
        }
      )
    }

    scoped.run('DELETE FROM "roam_weights" WHERE "account_id" = @account_id')

    for (const [tag, entry] of Object.entries(profile.tagWeights)) {
      scoped.run(
        `INSERT INTO "roam_weights" ("account_id", "kind", "item_key", "score", "extra_json", "updated_at")
         VALUES (@account_id, 'tag', @item_key, @score, NULL, @updated_at)`,
        { item_key: tag, score: entry.score, updated_at: entry.updatedAt || now }
      )
    }

    for (const [artist, entry] of Object.entries(profile.artistAffinity)) {
      scoped.run(
        `INSERT INTO "roam_weights" ("account_id", "kind", "item_key", "score", "extra_json", "updated_at")
         VALUES (@account_id, 'artist', @item_key, @score, @extra_json, @updated_at)`,
        {
          item_key: artist,
          score: entry.score,
          extra_json: entry.wyArtistId ? JSON.stringify({ wyArtistId: entry.wyArtistId }) : null,
          updated_at: entry.updatedAt || now,
        }
      )
    }

    const recentDedup = new Map<string, number>()
    for (const entry of profile.recentPlayed.slice(-MAX_RECENT_PLAYED)) {
      recentDedup.set(entry.fingerprint, entry.ts || now)
    }
    for (const [fingerprint, ts] of recentDedup.entries()) {
      scoped.run(
        `INSERT INTO "roam_weights" ("account_id", "kind", "item_key", "score", "extra_json", "updated_at")
         VALUES (@account_id, 'recent', @item_key, 1.0, NULL, @updated_at)`,
        { item_key: fingerprint, updated_at: ts }
      )
    }

    for (const tag of new Set(profile.preferredColdTags)) {
      scoped.run(
        `INSERT INTO "roam_weights" ("account_id", "kind", "item_key", "score", "extra_json", "updated_at")
         VALUES (@account_id, 'cold_tag', @item_key, 1.0, NULL, @updated_at)`,
        { item_key: tag, updated_at: now }
      )
    }
  })
}

export const getRoamSeedSnapshot = (): RoamSeedSnapshot => {
  const scoped = getAccountDb()
  const loveRows = scoped.all<TrackRow>(
    `SELECT t.*
     FROM "playlist_tracks" pt
     INNER JOIN "tracks" t ON t."track_key" = pt."track_key"
     WHERE pt."account_id" = @account_id AND pt."playlist_id" = @playlist_id
     ORDER BY pt."position" ASC
     LIMIT 200`,
    { playlist_id: LIST_IDS.LOVE }
  )

  const otherRows = scoped.all<TrackRow>(
    `SELECT DISTINCT t.*
     FROM "playlist_tracks" pt
     INNER JOIN "tracks" t ON t."track_key" = pt."track_key"
     WHERE pt."account_id" = @account_id
       AND pt."playlist_id" <> @love_id
       AND pt."playlist_id" <> @last_played_id
     LIMIT 300`,
    { love_id: LIST_IDS.LOVE, last_played_id: LIST_IDS.LAST_PLAYED }
  )

  const loveTracks = loveRows.map((row) => rowToMusicInfo(row))
  const libraryTracks = otherRows.map((row) => rowToMusicInfo(row))
  const playCounts = queryTopPlayedTracks(200)

  const dislikeRules: RoamDislikeRule[] = queryDislikeRules().map((row) => ({
    name: row.track_name,
    singer: row.singer,
  }))

  return {
    loveTracks,
    libraryTracks,
    playCounts,
    dislikeRules,
    profile: getRoamProfile(),
  }
}
