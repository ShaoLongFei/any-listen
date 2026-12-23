import { LIST_IDS, SPLIT_CHAR } from '@any-listen/common/constants'

import {
  emptyRoamProfile,
  type RoamDislikeRule,
  type RoamPlayCountRow,
  type RoamProfileData,
  type RoamSeedSnapshot,
} from '../../../../roam/types'
import { dbPrepare } from '../../db'
import { queryDislikeList } from '../dislike_list/dbHelper'
import { queryAllPlayCounts } from '../play_count/dbHelper'

const ROAM_PROFILE_FIELD = 'roam_profile_v1'

interface RawListTrackRow {
  id: string
  list_id: string
  name: string
  singer: string
  interval: string | null
  is_local: number
  meta: string
}

const rowToMusicInfo = (row: RawListTrackRow): AnyListen.Music.MusicInfo | null => {
  try {
    const meta = JSON.parse(row.meta)
    return {
      id: row.id,
      name: row.name,
      singer: row.singer,
      interval: row.interval,
      isLocal: Boolean(row.is_local),
      meta,
    } as AnyListen.Music.MusicInfo
  } catch {
    return null
  }
}

export const getRoamProfile = (): RoamProfileData => {
  const row = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='${ROAM_PROFILE_FIELD}'
  `).get()
  if (!row?.field_value) return emptyRoamProfile()
  try {
    const parsed = JSON.parse(row.field_value) as Partial<RoamProfileData>
    return {
      ...emptyRoamProfile(),
      ...parsed,
      events: Array.isArray(parsed.events) ? parsed.events : [],
      tagWeights: parsed.tagWeights && typeof parsed.tagWeights === 'object' ? parsed.tagWeights : {},
      artistAffinity: parsed.artistAffinity && typeof parsed.artistAffinity === 'object' ? parsed.artistAffinity : {},
      recentPlayed: Array.isArray(parsed.recentPlayed) ? parsed.recentPlayed : [],
      preferredColdTags: Array.isArray(parsed.preferredColdTags) ? parsed.preferredColdTags : [],
    }
  } catch {
    return emptyRoamProfile()
  }
}

export const saveRoamProfile = (profile: RoamProfileData): void => {
  dbPrepare<string>(`
    INSERT INTO "main"."metadata" ("field_name", "field_value")
    VALUES ('${ROAM_PROFILE_FIELD}', ?)
  `).run(JSON.stringify(profile))
}

export const getRoamSeedSnapshot = (): RoamSeedSnapshot => {
  const loveRows = dbPrepare<[string], RawListTrackRow>(`
    SELECT "id", "list_id", "name", "singer", "interval", "is_local", "meta"
    FROM "main"."my_list_music_info"
    WHERE "list_id" = ?
    LIMIT 200
  `).all(LIST_IDS.LOVE)

  const otherRows = dbPrepare<[string, string], RawListTrackRow>(`
    SELECT "id", "list_id", "name", "singer", "interval", "is_local", "meta"
    FROM "main"."my_list_music_info"
    WHERE "list_id" != ? AND "list_id" != ?
    LIMIT 300
  `).all(LIST_IDS.LOVE, LIST_IDS.LAST_PLAYED)

  const loveTracks = loveRows.map(rowToMusicInfo).filter((t): t is AnyListen.Music.MusicInfo => Boolean(t))
  const libraryTracks = otherRows.map(rowToMusicInfo).filter((t): t is AnyListen.Music.MusicInfo => Boolean(t))

  const playCounts: RoamPlayCountRow[] = []
  for (const row of queryAllPlayCounts().slice(0, 200)) {
    let musicInfo: AnyListen.Music.MusicInfo | null = null
    let updatedAt: number | undefined
    if (row.meta) {
      try {
        const parsed = JSON.parse(row.meta) as { musicInfo?: AnyListen.Music.MusicInfo; updatedAt?: number }
        musicInfo = parsed.musicInfo ?? null
        updatedAt = parsed.updatedAt
      } catch {}
    }
    playCounts.push({
      name: row.name,
      singer: row.singer,
      count: row.count,
      time: row.time,
      updatedAt,
      musicInfo,
    })
  }

  const dislikeRules: RoamDislikeRule[] = []
  for (const item of queryDislikeList()) {
    if (!item?.content) continue
    const [name, singer] = item.content.split(SPLIT_CHAR.DISLIKE_NAME)
    dislikeRules.push({
      name: name?.trim() || null,
      singer: singer?.trim() || null,
    })
  }

  return {
    loveTracks,
    libraryTracks,
    playCounts,
    dislikeRules,
    profile: getRoamProfile(),
  }
}
