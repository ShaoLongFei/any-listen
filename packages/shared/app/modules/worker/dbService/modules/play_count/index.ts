import {
  clearPlayCount,
  countPlayCount,
  insertPlayCount,
  queryAllPlayCounts,
  queryPlayCount,
  updatePlayCount,
  updatePlayTime,
  upsertPlayCount,
} from './dbHelper'
import type { PlayCount, PlayCountKey, PlayTime } from './statements'

interface PlayCountMeta {
  months?: Record<string, { count: number; seconds: number }>
  musicInfo?: AnyListen.Music.MusicInfo
  updatedAt?: number
}

const currentMonthKey = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const parseMeta = (raw: string | null | undefined): PlayCountMeta => {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as PlayCountMeta
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export const getPlayCount = (info: PlayCountKey) => {
  return queryPlayCount(info) ?? { count: 0, time: 0, meta: null }
}

export const playCountAdd = (info: PlayCountKey) => {
  const count = queryPlayCount(info)
  if (count) updatePlayCount({ ...info, count: count.count + 1 })
  else insertPlayCount([{ ...info, count: 1, time: 0 }])
}

export const playCountOverwrite = (info: PlayCount) => {
  const count = queryPlayCount(info)
  if (count) updatePlayCount(info)
  else insertPlayCount([{ ...info, time: 0 }])
}

export const playTimeAdd = (info: PlayTime) => {
  const count = queryPlayCount(info)
  if (count) updatePlayTime({ ...info, time: count.time + info.time })
  else insertPlayCount([{ ...info, count: 1 }])
}

export const playTimeOverwrite = (info: PlayTime) => {
  const count = queryPlayCount(info)
  if (count) updatePlayTime(info)
  else insertPlayCount([{ ...info, count: 1 }])
}

export const recordMonthlyPlay = (data: { musicInfo: AnyListen.Music.MusicInfo; seconds: number; month?: string }) => {
  const name = (data.musicInfo?.name || '').trim()
  const singer = (data.musicInfo?.singer || '').trim()
  if (!name) return
  const seconds = Math.max(1, Math.min(3600, Math.round(data.seconds || 0)))
  const month = data.month && /^\d{4}-\d{2}$/.test(data.month) ? data.month : currentMonthKey()

  const existing = queryPlayCount({ name, singer })
  const meta = parseMeta(existing?.meta)
  const months = { ...(meta.months ?? {}) }
  const prevMonth = months[month] ?? { count: 0, seconds: 0 }
  months[month] = {
    count: prevMonth.count + 1,
    seconds: prevMonth.seconds + seconds,
  }
  // Keep only the most recent 18 months per track to stay compact.
  const monthKeys = Object.keys(months).sort()
  while (monthKeys.length > 18) {
    const oldest = monthKeys.shift()!
    delete months[oldest]
  }
  meta.months = months
  meta.musicInfo = data.musicInfo
  meta.updatedAt = Date.now()

  upsertPlayCount({
    name,
    singer,
    count: (existing?.count ?? 0) + 1,
    time: (existing?.time ?? 0) + seconds,
    meta: JSON.stringify(meta),
  })
}

export const getMonthlyReport = (month?: string): AnyListen.IPCPlayer.MonthlyReport => {
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonthKey()
  const rows = queryAllPlayCounts()
  let totalPlays = 0
  let totalSeconds = 0
  const trackStats: AnyListen.IPCPlayer.MonthlyTrackStat[] = []
  const artistMap = new Map<string, { singer: string; count: number; seconds: number }>()

  for (const row of rows) {
    const meta = parseMeta(row.meta)
    const monthly = meta.months?.[targetMonth]
    if (!monthly || monthly.count <= 0) continue
    totalPlays += monthly.count
    totalSeconds += monthly.seconds
    trackStats.push({
      name: row.name,
      singer: row.singer,
      count: monthly.count,
      seconds: monthly.seconds,
      musicInfo: meta.musicInfo ?? null,
    })
    const artists = row.singer
      .split(/[、/,&]/)
      .map((s) => s.trim())
      .filter(Boolean)
    for (const artist of artists.length ? artists : ['未知歌手']) {
      const entry = artistMap.get(artist) ?? { singer: artist, count: 0, seconds: 0 }
      entry.count += monthly.count
      entry.seconds += monthly.seconds
      artistMap.set(artist, entry)
    }
  }

  trackStats.sort((a, b) => b.count - a.count || b.seconds - a.seconds)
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

export const playCountClear = () => {
  clearPlayCount()
}

export const playCountCount = () => {
  return countPlayCount()
}
