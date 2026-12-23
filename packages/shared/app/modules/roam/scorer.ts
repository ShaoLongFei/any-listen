import {
  decayWeight,
  isNoiseTrack,
  matchesDislikeRule,
  primaryArtist,
  trackFingerprint,
} from './normalize'
import type {
  RoamDislikeRule,
  RoamMode,
  RoamProfileData,
  RoamRouteKind,
  RoamSeedSnapshot,
  RoamTrackItem,
  RoamTrackReason,
} from './types'

export interface WeightedSeed {
  musicInfo: AnyListen.Music.MusicInfo
  fingerprint: string
  artist: string
  weight: number
  isLove: boolean
  lastPlayedAt: number
}

export interface ScoredCandidate {
  musicInfo: AnyListen.Music.MusicInfo
  fingerprint: string
  artist: string
  reason: RoamTrackReason
  baseScore: number
}

export interface SessionAffinityState {
  artistBoosts: Map<string, number>
  tagBoosts: Map<string, number>
  playlistPenalties: Map<string, number>
  sessionPlayedFingerprints: Set<string>
  recentArtists: string[]
  recentPlaylists: string[]
  excludedClusterArtists: Set<string>
}

export const ROUTE_QUOTAS: Record<RoamMode, Record<RoamRouteKind, number>> = {
  default: {
    cooccur: 0.45,
    simi_song: 0.1,
    familiar: 0.18,
    artist_deep: 0.08,
    tag_explore: 0.14,
    cold_start: 0.05,
  },
  familiar: {
    cooccur: 0.25,
    simi_song: 0.05,
    familiar: 0.48,
    artist_deep: 0.17,
    tag_explore: 0.05,
    cold_start: 0,
  },
  explore: {
    cooccur: 0.48,
    simi_song: 0.12,
    familiar: 0,
    artist_deep: 0.08,
    tag_explore: 0.27,
    cold_start: 0.05,
  },
  seed: {
    cooccur: 0.62,
    simi_song: 0.18,
    familiar: 0,
    artist_deep: 0.12,
    tag_explore: 0.08,
    cold_start: 0,
  },
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000

/**
 * Build weighted taste seeds from local LOVE list, user playlists, play counts, and decayed feedback events.
 */
export const buildWeightedSeeds = (snapshot: RoamSeedSnapshot, now = Date.now()): WeightedSeed[] => {
  const byFp = new Map<string, WeightedSeed>()
  const addOrMerge = (
    musicInfo: AnyListen.Music.MusicInfo,
    weightDelta: number,
    opts: { isLove?: boolean; lastPlayedAt?: number } = {}
  ) => {
    if (!musicInfo?.name || !musicInfo.id) return
    if (matchesDislikeRule(musicInfo.name, musicInfo.singer, snapshot.dislikeRules)) return
    const fp = trackFingerprint(musicInfo.name, musicInfo.singer)
    const artist = primaryArtist(musicInfo.singer)
    const existing = byFp.get(fp)
    if (!existing) {
      byFp.set(fp, {
        musicInfo,
        fingerprint: fp,
        artist,
        weight: weightDelta,
        isLove: Boolean(opts.isLove),
        lastPlayedAt: opts.lastPlayedAt ?? 0,
      })
      return
    }
    existing.weight += weightDelta
    if (opts.isLove) existing.isLove = true
    if (opts.lastPlayedAt && opts.lastPlayedAt > existing.lastPlayedAt) {
      existing.lastPlayedAt = opts.lastPlayedAt
    }
    // Prefer online track metadata (especially wy) when merging duplicates
    const existingIsWy = !existing.musicInfo.isLocal && existing.musicInfo.meta.source === 'wy'
    const candidateIsWy = !musicInfo.isLocal && musicInfo.meta.source === 'wy'
    if ((!existingIsWy && candidateIsWy) || (existing.musicInfo.isLocal && !musicInfo.isLocal)) {
      existing.musicInfo = musicInfo
    }
  }

  for (const track of snapshot.loveTracks) {
    addOrMerge(track, 4.0, { isLove: true })
  }
  for (const track of snapshot.libraryTracks) {
    addOrMerge(track, 1.8)
  }
  for (const row of snapshot.playCounts) {
    if (!row.musicInfo) continue
    const decay = decayWeight(row.updatedAt ?? 0, now, 45)
    const countScore = Math.min(6, Math.log1p(Math.max(0, row.count)) * 1.9)
    const timeScore = Math.min(3, Math.log1p(Math.max(0, row.time) / 60) * 0.8)
    addOrMerge(row.musicInfo, (countScore + timeScore) * (0.4 + 0.6 * decay), {
      lastPlayedAt: row.updatedAt ?? 0,
    })
  }

  // Apply decayed roaming feedback events
  for (const ev of snapshot.profile.events) {
    const existing = byFp.get(ev.fingerprint)
    if (!existing) continue
    const decay = decayWeight(ev.ts, now, 30)
    if (ev.ts > existing.lastPlayedAt) existing.lastPlayedAt = ev.ts
    switch (ev.event) {
      case 'like':
        existing.weight += 3.5 * decay
        existing.isLove = true
        break
      case 'complete':
        existing.weight += 2.2 * decay
        break
      case 'skip_early':
        existing.weight -= 1.8 * decay
        break
      case 'dislike':
        existing.weight = -100
        break
      default:
        break
    }
  }

  return [...byFp.values()]
    .filter((s) => s.weight > 0.2)
    .sort((a, b) => b.weight - a.weight)
}

/**
 * Pick 2-3 cohesive anchor seeds from one taste cluster so co-occurrence intersection finds genuine neighbors
 * instead of mixing unrelated genres in one batch.
 */
export const pickAnchorSeeds = (
  seeds: WeightedSeed[],
  session: Pick<SessionAffinityState, 'artistBoosts' | 'excludedClusterArtists'>,
  count = 3,
  rng: () => number = Math.random
): WeightedSeed[] => {
  if (!seeds.length) return []
  const pool = seeds.slice(0, 60)
  const preferredPool = pool.filter((s) => !session.excludedClusterArtists.has(s.artist))
  const working = preferredPool.length >= 2 ? preferredPool : pool

  // Weighted random pick of primary anchor from top working seeds
  const scored = working.map((s) => {
    const boost = session.artistBoosts.get(s.artist) ?? 0
    return { seed: s, w: Math.max(0.1, s.weight + boost * 1.5) }
  })
  const totalW = scored.reduce((sum, x) => sum + x.w, 0)
  let pick = rng() * totalW
  let primary = scored[0].seed
  for (const item of scored) {
    pick -= item.w
    if (pick <= 0) {
      primary = item.seed
      break
    }
  }

  const chosen: WeightedSeed[] = [primary]
  const usedFp = new Set<string>([primary.fingerprint])
  const usedArtist = new Set<string>([primary.artist])

  // Precompute deterministic jittered score before sorting, then prefer distinct artists across all picks
  const remaining = scored
    .filter((x) => !usedFp.has(x.seed.fingerprint))
    .map((x) => ({ ...x, sortScore: x.w * (0.75 + rng() * 0.5) }))
    .sort((a, b) => b.sortScore - a.sortScore)

  for (const strictArtist of [true, false]) {
    for (const item of remaining) {
      if (chosen.length >= count) break
      if (usedFp.has(item.seed.fingerprint)) continue
      if (strictArtist && usedArtist.has(item.seed.artist)) continue
      chosen.push(item.seed)
      usedFp.add(item.seed.fingerprint)
      usedArtist.add(item.seed.artist)
    }
  }

  return chosen
}

/**
 * Co-occurrence scoring across multiple playlists' trackIds (Item-CF without a training server).
 * Tracks appearing in >= 2 independent playlists receive a superlinear boost.
 */
export interface CooccurIdEntry {
  wySongId: string
  cooccurCount: number
  sourcePlaylistIds: string[]
  tags: string[]
  score: number
}

export const rankCooccurringTrackIds = (
  playlists: Array<{ id: string; trackIds: string[]; tags: string[]; weight?: number }>,
  excludeWySongIds: Set<string>,
  maxResults = 36
): CooccurIdEntry[] => {
  const map = new Map<
    string,
    {
      count: number
      weightedSum: number
      playlistIds: Set<string>
      tags: Set<string>
    }
  >()

  for (const pl of playlists) {
    const plWeight = pl.weight ?? 1
    // Slightly penalize massive 1000+ track dump playlists so curated 30-150 track lists dominate
    const sizeFactor = pl.trackIds.length > 300 ? 0.65 : pl.trackIds.length > 150 ? 0.85 : 1.0
    const seenInPl = new Set<string>()
    for (let idx = 0; idx < pl.trackIds.length; idx++) {
      const id = String(pl.trackIds[idx])
      if (!id || seenInPl.has(id) || excludeWySongIds.has(id)) continue
      seenInPl.add(id)
      // Slight preference for top 100 tracks in playlist, tiny decay after
      const posFactor = idx < 80 ? 1.0 : 0.85
      const delta = plWeight * sizeFactor * posFactor
      let entry = map.get(id)
      if (!entry) {
        entry = { count: 0, weightedSum: 0, playlistIds: new Set(), tags: new Set() }
        map.set(id, entry)
      }
      entry.count += 1
      entry.weightedSum += delta
      entry.playlistIds.add(pl.id)
      for (const tag of pl.tags) entry.tags.add(tag)
    }
  }

  const ranked: CooccurIdEntry[] = []
  for (const [wySongId, entry] of map.entries()) {
    // Superlinear boost for multi-playlist co-occurrence: 1 -> 1.0, 2 -> 3.03, 3 -> 5.80
    const score = Math.pow(entry.count, 1.6) * (0.6 + 0.4 * (entry.weightedSum / entry.count))
    ranked.push({
      wySongId,
      cooccurCount: entry.count,
      sourcePlaylistIds: [...entry.playlistIds],
      tags: [...entry.tags],
      score,
    })
  }

  ranked.sort((a, b) => b.score - a.score)
  return ranked.slice(0, maxResults)
}

/**
 * Filter, score, blend across routes, and apply MMR sliding-window artist & playlist dispersal.
 */
export const selectRoamBatch = (params: {
  mode: RoamMode
  candidates: ScoredCandidate[]
  batchSize: number
  dislikeRules: RoamDislikeRule[]
  libraryFingerprints: Set<string>
  recentPlayedMap: Map<string, number>
  profile: RoamProfileData
  session: SessionAffinityState
  seedNames: string[]
  now?: number
  rng?: () => number
}): RoamTrackItem[] => {
  const now = params.now ?? Date.now()
  const rng = params.rng ?? Math.random
  const quotas = ROUTE_QUOTAS[params.mode]

  // 1. Deduplicate by fingerprint, keeping highest baseScore candidate
  const deduped = new Map<string, ScoredCandidate>()
  for (const cand of params.candidates) {
    if (!cand.musicInfo?.id || !cand.musicInfo?.name) continue
    if (params.session.sessionPlayedFingerprints.has(cand.fingerprint)) continue
    if (matchesDislikeRule(cand.musicInfo.name, cand.musicInfo.singer, params.dislikeRules)) continue
    if (isNoiseTrack(cand.musicInfo.name, params.seedNames)) continue
    if (params.mode === 'explore' && params.libraryFingerprints.has(cand.fingerprint)) continue

    const recentTs = params.recentPlayedMap.get(cand.fingerprint)
    if (recentTs && now - recentTs < SEVEN_DAYS_MS && params.mode === 'explore') continue

    const existing = deduped.get(cand.fingerprint)
    if (!existing || cand.baseScore > existing.baseScore) {
      deduped.set(cand.fingerprint, cand)
    }
  }

  // 2. Compute final personalized score per candidate
  interface RankedItem {
    cand: ScoredCandidate
    finalScore: number
  }
  const scoredList: RankedItem[] = []
  for (const cand of deduped.values()) {
    let score = cand.baseScore

    // Long-term profile artist affinity
    const profArtist = params.profile.artistAffinity[cand.artist]
    if (profArtist) {
      score += profArtist.score * decayWeight(profArtist.updatedAt, now, 30) * 0.4
    }

    // Live session artist boost/penalty
    const sessionArtist = params.session.artistBoosts.get(cand.artist) ?? 0
    score += sessionArtist * 1.2

    // Live session + profile tag affinity
    if (cand.reason.tags?.length) {
      let tagDelta = 0
      for (const tag of cand.reason.tags) {
        const pt = params.profile.tagWeights[tag]
        if (pt) tagDelta += pt.score * decayWeight(pt.updatedAt, now, 30) * 0.15
        tagDelta += (params.session.tagBoosts.get(tag) ?? 0) * 0.6
      }
      score += Math.max(-2, Math.min(2.5, tagDelta))
    }

    // Playlist penalty if user skipped tracks from the same playlist
    if (cand.reason.sourcePlaylistId) {
      score += params.session.playlistPenalties.get(cand.reason.sourcePlaylistId) ?? 0
    }

    // Cooldown penalty for recently played tracks
    const recentTs = params.recentPlayedMap.get(cand.fingerprint)
    if (recentTs) {
      const ageMs = now - recentTs
      if (ageMs < SEVEN_DAYS_MS) {
        score -= 4.0
      } else if (ageMs < FOURTEEN_DAYS_MS && cand.reason.route !== 'familiar') {
        score -= 1.2
      }
    }

    // Small controlled jitter so repeated batches feel organic
    score += (rng() - 0.5) * 0.35

    scoredList.push({ cand, finalScore: score })
  }

  // Group candidates by route, sorted desc by finalScore
  const byRoute = new Map<RoamRouteKind, RankedItem[]>()
  for (const item of scoredList) {
    const arr = byRoute.get(item.cand.reason.route) ?? []
    arr.push(item)
    byRoute.set(item.cand.reason.route, arr)
  }
  for (const arr of byRoute.values()) {
    arr.sort((a, b) => b.finalScore - a.finalScore)
  }

  // 3. Interleaved quota selection with sliding-window artist & playlist dispersal
  const picked: RoamTrackItem[] = []
  const pickedFps = new Set<string>()
  const artistWindow = [...params.session.recentArtists.slice(-4)]
  const playlistWindow = [...params.session.recentPlaylists.slice(-2)]

  const routeOrder: RoamRouteKind[] = ['cooccur', 'cooccur', 'familiar', 'simi_song', 'artist_deep', 'tag_explore', 'cold_start']
  const uniqueRoutes: RoamRouteKind[] = ['cooccur', 'familiar', 'tag_explore', 'simi_song', 'artist_deep', 'cold_start']
  const targetCounts = new Map<RoamRouteKind, number>()
  for (const route of uniqueRoutes) {
    targetCounts.set(route, Math.round(params.batchSize * (quotas[route] ?? 0)))
  }
  const routePickedCounts = new Map<RoamRouteKind, number>()

  const canPlace = (cand: ScoredCandidate, strict: boolean): boolean => {
    if (pickedFps.has(cand.fingerprint)) return false
    if (!strict) return true
    // Max 1 track per primary artist within sliding window of 5 tracks
    if (cand.artist && artistWindow.slice(-4).includes(cand.artist)) return false
    // Max 1 track per source playlist within sliding window of 3 tracks
    if (cand.reason.sourcePlaylistId && playlistWindow.slice(-2).includes(cand.reason.sourcePlaylistId)) return false
    return true
  }

  const commitPick = (item: RankedItem) => {
    picked.push({
      musicInfo: item.cand.musicInfo,
      reason: item.cand.reason,
      score: Number(item.finalScore.toFixed(3)),
    })
    pickedFps.add(item.cand.fingerprint)
    if (item.cand.artist) artistWindow.push(item.cand.artist)
    if (item.cand.reason.sourcePlaylistId) playlistWindow.push(item.cand.reason.sourcePlaylistId)
    routePickedCounts.set(item.cand.reason.route, (routePickedCounts.get(item.cand.reason.route) ?? 0) + 1)
  }

  // Pass 1: honor route quotas with strict sliding-window diversity
  let madeProgress = true
  while (picked.length < params.batchSize && madeProgress) {
    madeProgress = false
    for (const route of routeOrder) {
      if (picked.length >= params.batchSize) break
      const quota = targetCounts.get(route) ?? 0
      const already = routePickedCounts.get(route) ?? 0
      if (already >= quota) continue
      const list = byRoute.get(route)
      if (!list?.length) continue
      const matchIdx = list.findIndex((item) => canPlace(item.cand, true))
      if (matchIdx >= 0) {
        commitPick(list.splice(matchIdx, 1)[0])
        madeProgress = true
      }
    }
  }

  // Pass 2: backfill remaining slots from highest-scoring candidates across all routes (strict diversity first, then relaxed)
  const remainingAll = [...byRoute.values()]
    .flat()
    .filter((item) => !pickedFps.has(item.cand.fingerprint))
    .sort((a, b) => b.finalScore - a.finalScore)

  for (const strict of [true, false]) {
    for (const item of remainingAll) {
      if (picked.length >= params.batchSize) break
      if (!canPlace(item.cand, strict)) continue
      commitPick(item)
    }
  }

  return picked
}
