import { getAccountDb } from '../../db'
import { rowToMusicInfo, upsertTrackFromMusicInfo, type TrackRow } from '../tracks'

interface MonthlyJoinedRow extends TrackRow {
  ms_play_count: number
  ms_total_seconds: number
  ms_last_played_at: number
}

interface AggregatedTrackRow extends TrackRow {
  agg_count: number
  agg_seconds: number
  agg_last_played_at: number
}

export interface PlayCountKey {
  name: string
  singer: string
}

const currentMonthKey = (): string => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export const recordMonthlyPlay = (data: { musicInfo: Koda.Music.MusicInfo; seconds: number; month?: string }): void => {
  const name = (data.musicInfo?.name || '').trim()
  if (!name) return
  const seconds = Math.max(1, Math.min(3600, Math.round(data.seconds || 0)))
  const month = data.month && /^\d{4}-\d{2}$/.test(data.month) ? data.month : currentMonthKey()
  const now = Date.now()

  const scoped = getAccountDb()
  scoped.transaction(() => {
    const trackKey = upsertTrackFromMusicInfo(data.musicInfo, now)
    scoped.run(
      `INSERT INTO "track_play_stats_monthly" (
         "account_id", "month", "track_key", "play_count", "total_seconds", "last_played_at"
       ) VALUES (
         @account_id, @month, @track_key, 1, @seconds, @now
       )
       ON CONFLICT("account_id", "month", "track_key") DO UPDATE SET
         "play_count" = "track_play_stats_monthly"."play_count" + 1,
         "total_seconds" = "track_play_stats_monthly"."total_seconds" + excluded."total_seconds",
         "last_played_at" = excluded."last_played_at"`,
      { month, track_key: trackKey, seconds, now }
    )
    scoped.run(
      `UPDATE "player_state"
       SET "total_play_count" = "total_play_count" + 1,
           "total_listen_sec" = "total_listen_sec" + @seconds,
           "updated_at" = @now
       WHERE "account_id" = @account_id`,
      { seconds, now }
    )
  })
}

export const getMonthlyReport = (month?: string): Koda.IPCPlayer.MonthlyReport => {
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonthKey()
  const scoped = getAccountDb()
  const rows = scoped.all<MonthlyJoinedRow>(
    `SELECT
       t.*,
       ms."play_count" AS "ms_play_count",
       ms."total_seconds" AS "ms_total_seconds",
       ms."last_played_at" AS "ms_last_played_at"
     FROM "track_play_stats_monthly" ms
     INNER JOIN "tracks" t ON t."track_key" = ms."track_key"
     WHERE ms."account_id" = @account_id AND ms."month" = @month AND ms."play_count" > 0
     ORDER BY ms."play_count" DESC, ms."total_seconds" DESC`,
    { month: targetMonth }
  )

  let totalPlays = 0
  let totalSeconds = 0
  const trackStats: Koda.IPCPlayer.MonthlyTrackStat[] = []
  const artistMap = new Map<string, { singer: string; count: number; seconds: number }>()

  for (const row of rows) {
    totalPlays += row.ms_play_count
    totalSeconds += row.ms_total_seconds
    trackStats.push({
      name: row.name,
      singer: row.singer,
      count: row.ms_play_count,
      seconds: row.ms_total_seconds,
      musicInfo: rowToMusicInfo(row),
    })
    const artists = row.singer
      .split(/[、/,&]/)
      .map((s) => s.trim())
      .filter(Boolean)
    for (const artist of artists.length ? artists : ['未知歌手']) {
      const entry = artistMap.get(artist) ?? { singer: artist, count: 0, seconds: 0 }
      entry.count += row.ms_play_count
      entry.seconds += row.ms_total_seconds
      artistMap.set(artist, entry)
    }
  }

  const topArtists = [...artistMap.values()]
    .sort((a, b) => b.count - a.count || b.seconds - a.seconds)
    .slice(0, 5)

  return {
    month: targetMonth,
    totalPlays,
    totalSeconds,
    topTracks: trackStats.slice(0, 10),
    topArtists,
  }
}

export const queryTopPlayedTracks = (limit = 200): Array<{
  name: string
  singer: string
  count: number
  time: number
  updatedAt: number
  musicInfo: Koda.Music.MusicInfo
}> => {
  const rows = getAccountDb().all<AggregatedTrackRow>(
    `SELECT
       t.*,
       SUM(ms."play_count") AS "agg_count",
       SUM(ms."total_seconds") AS "agg_seconds",
       MAX(ms."last_played_at") AS "agg_last_played_at"
     FROM "track_play_stats_monthly" ms
     INNER JOIN "tracks" t ON t."track_key" = ms."track_key"
     WHERE ms."account_id" = @account_id
     GROUP BY ms."track_key"
     ORDER BY "agg_count" DESC, "agg_last_played_at" DESC
     LIMIT @limit`,
    { limit }
  )
  return rows.map((row) => ({
    name: row.name,
    singer: row.singer,
    count: row.agg_count,
    time: row.agg_seconds,
    updatedAt: row.agg_last_played_at,
    musicInfo: rowToMusicInfo(row),
  }))
}

export const getPlayCount = (info: PlayCountKey): { count: number; time: number; meta: null } => {
  const row = getAccountDb().get<{ count: number; time: number }>(
    `SELECT
       COALESCE(SUM(ms."play_count"), 0) AS "count",
       COALESCE(SUM(ms."total_seconds"), 0) AS "time"
     FROM "track_play_stats_monthly" ms
     INNER JOIN "tracks" t ON t."track_key" = ms."track_key"
     WHERE ms."account_id" = @account_id AND t."name" = @name AND t."singer" = @singer`,
    { name: info.name, singer: info.singer }
  )
  return { count: row?.count ?? 0, time: row?.time ?? 0, meta: null }
}

export const playCountClear = (): void => {
  getAccountDb().run('DELETE FROM "track_play_stats_monthly" WHERE "account_id" = @account_id')
}

export const playCountCount = (): number => {
  const row = getAccountDb().get<{ count: number }>(
    `SELECT COUNT(DISTINCT "track_key") AS count FROM "track_play_stats_monthly"
     WHERE "account_id" = @account_id`
  )
  return row?.count ?? 0
}
