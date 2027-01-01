import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { createDbRoamGraphCache, createFileRoamGraphCache, RoamGraphCache, type RoamGraphDbAdapter } from './graphCache'
import { decayWeight, primaryArtist, trackFingerprint } from './normalize'
import {
  buildWeightedSeeds,
  pickAnchorSeeds,
  rankCooccurringTrackIds,
  selectRoamBatch,
  type ScoredCandidate,
  type SessionAffinityState,
  type WeightedSeed,
} from './scorer'
import {
  emptyRoamProfile,
  STARTER_COLD_TAGS,
  type RoamBatchResponse,
  type RoamFeedbackRequest,
  type RoamFeedbackResponse,
  type RoamMode,
  type RoamNextBatchRequest,
  type RoamProfileData,
  type RoamProfileSummary,
  type RoamSeedSnapshot,
  type RoamStartRequest,
  type RoamTrackItem,
} from './types'
import { WyGraphClient, type WyGraphFetcher } from './wyGraphClient'

interface RoamSession {
  id: string
  mode: RoamMode
  seedTrack: Koda.Music.MusicInfo | null
  coldStartTags: string[]
  affinity: SessionAffinityState
  consecutiveEarlySkips: number
  lastBatchPlaylistIds: Map<string, string>
  lastBatchTags: Map<string, string[]>
  createdAt: number
  updatedAt: number
}

export interface RoamDataPort {
  getSeedSnapshot: () => Promise<RoamSeedSnapshot>
  saveProfile: (profile: RoamProfileData) => Promise<void>
}

const MAX_SESSIONS = 16
const MAX_PROFILE_EVENTS = 400
const MAX_RECENT_PLAYED = 500
const DEFAULT_BATCH_SIZE = 14

const createEmptyAffinity = (): SessionAffinityState => ({
  artistBoosts: new Map(),
  tagBoosts: new Map(),
  playlistPenalties: new Map(),
  sessionPlayedFingerprints: new Set(),
  recentArtists: [],
  recentPlaylists: [],
  excludedClusterArtists: new Set(),
})

export class RoamEngine {
  private readonly sessions = new Map<string, RoamSession>()
  private readonly graphClient: WyGraphClient
  private readonly dataPort: RoamDataPort
  private profileWriteChain: Promise<void> = Promise.resolve()

  constructor(options: { cache: RoamGraphCache; dataPort: RoamDataPort; fetcher?: WyGraphFetcher }) {
    this.graphClient = new WyGraphClient(options.cache, options.fetcher)
    this.dataPort = options.dataPort
  }

  private enqueueProfileWrite(mutator: (profile: RoamProfileData) => RoamProfileData | null): Promise<void> {
    const task = this.profileWriteChain
      .catch(() => {})
      .then(async () => {
        const latest = await this.dataPort.getSeedSnapshot()
        const next = mutator({
          ...emptyRoamProfile(),
          ...latest.profile,
          events: [...(latest.profile.events ?? [])],
          tagWeights: { ...(latest.profile.tagWeights ?? {}) },
          artistAffinity: { ...(latest.profile.artistAffinity ?? {}) },
          recentPlayed: [...(latest.profile.recentPlayed ?? [])],
        })
        if (next) {
          await this.dataPort.saveProfile(next)
        }
      })
    this.profileWriteChain = task.catch(() => {})
    return task
  }

  private trimSessionMemory(session: RoamSession): void {
    const fps = session.affinity.sessionPlayedFingerprints
    if (fps.size > 500) {
      const keep = [...fps].slice(-400)
      fps.clear()
      for (const fp of keep) fps.add(fp)
    }
    if (session.lastBatchPlaylistIds.size > 200) {
      const entries = [...session.lastBatchPlaylistIds.entries()].slice(-150)
      session.lastBatchPlaylistIds.clear()
      for (const [k, v] of entries) session.lastBatchPlaylistIds.set(k, v)
    }
    if (session.lastBatchTags.size > 200) {
      const entries = [...session.lastBatchTags.entries()].slice(-150)
      session.lastBatchTags.clear()
      for (const [k, v] of entries) session.lastBatchTags.set(k, v)
    }
  }

  async getProfileSummary(): Promise<RoamProfileSummary> {
    const snapshot = await this.dataPort.getSeedSnapshot()
    const now = Date.now()
    const seeds = buildWeightedSeeds(snapshot, now)

    const topTags = Object.entries(snapshot.profile.tagWeights)
      .map(([tag, entry]) => ({ tag, score: entry.score * decayWeight(entry.updatedAt, now, 30) }))
      .filter((x) => x.score > 0.2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.tag)

    const artistScoreMap = new Map<string, { label: string; score: number }>()
    for (const seed of seeds.slice(0, 50)) {
      const norm = seed.artist
      if (!norm) continue
      const display = seed.musicInfo.singer.split(/[、/,&]/)[0]?.trim() || seed.musicInfo.singer
      const prev = artistScoreMap.get(norm)
      artistScoreMap.set(norm, { label: prev?.label ?? display, score: (prev?.score ?? 0) + seed.weight })
    }
    const topArtists = [...artistScoreMap.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.label)

    const roamListenCount = snapshot.profile.events.filter(
      (e) => e.event === 'complete' || e.event === 'like'
    ).length

    return {
      hasTasteHistory: seeds.length >= 3,
      libraryCount: snapshot.loveTracks.length + snapshot.libraryTracks.length,
      playCountTotal: snapshot.playCounts.reduce((acc, r) => acc + (r.count || 0), 0),
      roamListenCount,
      topTags,
      topArtists,
      preferredColdTags: snapshot.profile.preferredColdTags ?? [],
      starterTags: [...STARTER_COLD_TAGS],
    }
  }

  async start(req: RoamStartRequest = {}): Promise<RoamBatchResponse> {
    const mode: RoamMode = req.seedTrack ? 'seed' : req.mode ?? 'default'
    const sessionId = randomUUID()
    const coldStartTags = (req.coldStartTags ?? []).map((t) => t.trim()).filter(Boolean)

    const session: RoamSession = {
      id: sessionId,
      mode,
      seedTrack: req.seedTrack ?? null,
      coldStartTags,
      affinity: createEmptyAffinity(),
      consecutiveEarlySkips: 0,
      lastBatchPlaylistIds: new Map(),
      lastBatchTags: new Map(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    if (req.seedTrack) {
      const fp = trackFingerprint(req.seedTrack.name, req.seedTrack.singer)
      session.affinity.sessionPlayedFingerprints.add(fp)
    }

    this.sessions.set(sessionId, session)
    while (this.sessions.size > MAX_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value
      if (!oldestKey) break
      this.sessions.delete(oldestKey)
    }

    // Persist user-picked cold-start tags if provided
    if (coldStartTags.length) {
      await this.enqueueProfileWrite((profile) => ({
        ...profile,
        preferredColdTags: coldStartTags.slice(0, 5),
      })).catch(() => {})
    }

    return this.generateBatch(session, DEFAULT_BATCH_SIZE)
  }

  async nextBatch(req: RoamNextBatchRequest): Promise<RoamBatchResponse> {
    let session = this.sessions.get(req.sessionId)
    if (!session) {
      // Recover gracefully if session expired (e.g., server restart), enforcing MAX_SESSIONS
      session = {
        id: req.sessionId || randomUUID(),
        mode: 'default',
        seedTrack: null,
        coldStartTags: [],
        affinity: createEmptyAffinity(),
        consecutiveEarlySkips: 0,
        lastBatchPlaylistIds: new Map(),
        lastBatchTags: new Map(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      this.sessions.set(session.id, session)
      while (this.sessions.size > MAX_SESSIONS) {
        const oldestKey = this.sessions.keys().next().value
        if (!oldestKey) break
        this.sessions.delete(oldestKey)
      }
    }

    for (const fp of req.excludeFingerprints ?? []) {
      session.affinity.sessionPlayedFingerprints.add(fp)
    }
    session.updatedAt = Date.now()

    return this.generateBatch(session, req.batchSize ?? DEFAULT_BATCH_SIZE)
  }

  async feedback(req: RoamFeedbackRequest): Promise<RoamFeedbackResponse> {
    const now = Date.now()
    const fp = trackFingerprint(req.musicInfo.name, req.musicInfo.singer)
    const artist = primaryArtist(req.musicInfo.singer)
    const duration = Math.max(0, req.durationSeconds ?? 0)
    const listened = Math.max(0, req.listenedSeconds ?? 0)
    const ratio = duration > 0 ? Math.min(1, listened / duration) : req.event === 'complete' ? 1 : 0

    const session = req.sessionId ? this.sessions.get(req.sessionId) : undefined
    const tags = req.tags?.length ? req.tags : session?.lastBatchTags.get(fp) ?? []
    const sourcePlaylistId = session?.lastBatchPlaylistIds.get(fp)

    // 1. Update live session affinity & detect consecutive early skips ("换气")
    let shouldRefreshUpcoming = false
    let consecutiveEarlySkips = session?.consecutiveEarlySkips ?? 0

    if (session) {
      session.affinity.sessionPlayedFingerprints.add(fp)
      const curArtist = session.affinity.artistBoosts.get(artist) ?? 0
      const updateTags = (delta: number) => {
        for (const tag of tags) {
          const cur = session.affinity.tagBoosts.get(tag) ?? 0
          session.affinity.tagBoosts.set(tag, Math.max(-4, Math.min(4, cur + delta)))
        }
      }

      switch (req.event) {
        case 'like':
          session.affinity.artistBoosts.set(artist, Math.min(4, curArtist + 1.8))
          updateTags(1.2)
          session.consecutiveEarlySkips = 0
          break
        case 'complete':
          session.affinity.artistBoosts.set(artist, Math.min(4, curArtist + 0.9))
          updateTags(0.6)
          session.consecutiveEarlySkips = 0
          break
        case 'skip_early':
          session.affinity.artistBoosts.set(artist, Math.max(-4, curArtist - 1.4))
          updateTags(-0.7)
          if (sourcePlaylistId) {
            const curPl = session.affinity.playlistPenalties.get(sourcePlaylistId) ?? 0
            session.affinity.playlistPenalties.set(sourcePlaylistId, Math.max(-4, curPl - 1.5))
          }
          session.consecutiveEarlySkips += 1
          if (session.consecutiveEarlySkips >= 2) {
            // Pivot away from current cluster artist and request fresh upcoming tracks
            if (artist) session.affinity.excludedClusterArtists.add(artist)
            shouldRefreshUpcoming = true
            session.consecutiveEarlySkips = 0
          }
          break
        case 'dislike':
          session.affinity.artistBoosts.set(artist, Math.max(-4, curArtist - 2.2))
          updateTags(-1.0)
          if (sourcePlaylistId) {
            const curPl = session.affinity.playlistPenalties.get(sourcePlaylistId) ?? 0
            session.affinity.playlistPenalties.set(sourcePlaylistId, Math.max(-4, curPl - 2.0))
          }
          session.consecutiveEarlySkips += 1
          if (session.consecutiveEarlySkips >= 2) {
            if (artist) session.affinity.excludedClusterArtists.add(artist)
            shouldRefreshUpcoming = true
            session.consecutiveEarlySkips = 0
          }
          break
        case 'skip_mid':
          session.affinity.artistBoosts.set(artist, Math.max(-4, curArtist - 0.3))
          session.consecutiveEarlySkips = 0
          break
        case 'play_error':
          // Do not penalize taste for playback source failures
          break
      }
      consecutiveEarlySkips = session.consecutiveEarlySkips
      session.updatedAt = now
    }

    // 2. Persist decayed behavioral signals to per-account profile (serialized to prevent RMW races)
    if (req.event !== 'play_error') {
      try {
        await this.enqueueProfileWrite((profile) => {
          profile.events.push({
            fingerprint: fp,
            name: req.musicInfo.name,
            singer: req.musicInfo.singer,
            musicId: req.musicInfo.id,
            source: req.musicInfo.meta.source,
            event: req.event,
            ratio: Number(ratio.toFixed(2)),
            ts: now,
            tags: tags.slice(0, 4),
          })
          if (profile.events.length > MAX_PROFILE_EVENTS) {
            profile.events = profile.events.slice(-MAX_PROFILE_EVENTS)
          }

          // Update recent played cooldown log
          const filteredRecent = profile.recentPlayed.filter((r) => r.fingerprint !== fp)
          filteredRecent.push({ fingerprint: fp, ts: now })
          profile.recentPlayed = filteredRecent.slice(-MAX_RECENT_PLAYED)

          // Update artist affinity
          if (artist) {
            const prev = profile.artistAffinity[artist]
            const decayed = prev ? prev.score * decayWeight(prev.updatedAt, now, 30) : 0
            const delta =
              req.event === 'like'
                ? 1.8
                : req.event === 'complete'
                  ? 0.8
                  : req.event === 'skip_early'
                    ? -0.9
                    : req.event === 'dislike'
                      ? -2.0
                      : -0.2
            profile.artistAffinity[artist] = {
              score: Math.max(-6, Math.min(8, Number((decayed + delta).toFixed(3)))),
              updatedAt: now,
              wyArtistId:
                (typeof req.musicInfo.meta.wyArtistId === 'string'
                  ? req.musicInfo.meta.wyArtistId
                  : prev?.wyArtistId) ?? undefined,
            }
          }

          // Update learned tag weights
          const tagDelta =
            req.event === 'like'
              ? 1.4
              : req.event === 'complete'
                ? 0.7
                : req.event === 'skip_early'
                  ? -0.4
                  : req.event === 'dislike'
                    ? -0.9
                    : 0
          if (tagDelta !== 0) {
            for (const tag of tags) {
              const prev = profile.tagWeights[tag]
              const decayed = prev ? prev.score * decayWeight(prev.updatedAt, now, 30) : 0
              profile.tagWeights[tag] = {
                score: Math.max(-4, Math.min(10, Number((decayed + tagDelta).toFixed(3)))),
                updatedAt: now,
              }
            }
          }

          return profile
        })
      } catch {
        // Persistence errors must never interrupt playback
      }
    }

    return { shouldRefreshUpcoming, consecutiveEarlySkips }
  }

  private async generateBatch(session: RoamSession, batchSize: number): Promise<RoamBatchResponse> {
    const now = Date.now()
    const snapshot = await this.dataPort.getSeedSnapshot()
    const weightedSeeds = buildWeightedSeeds(snapshot, now)

    const libraryFingerprints = new Set<string>()
    for (const t of [...snapshot.loveTracks, ...snapshot.libraryTracks]) {
      libraryFingerprints.add(trackFingerprint(t.name, t.singer))
    }

    const recentPlayedMap = new Map<string, number>()
    for (const entry of snapshot.profile.recentPlayed ?? []) {
      recentPlayedMap.set(entry.fingerprint, entry.ts)
    }
    for (const row of snapshot.playCounts) {
      if (row.updatedAt) {
        const fp = trackFingerprint(row.name, row.singer)
        const prev = recentPlayedMap.get(fp) ?? 0
        if (row.updatedAt > prev) recentPlayedMap.set(fp, row.updatedAt)
      }
    }

    // 1. Determine anchor seeds
    let anchorSeeds: WeightedSeed[] = []
    if (session.mode === 'seed' && session.seedTrack) {
      anchorSeeds = [
        {
          musicInfo: session.seedTrack,
          fingerprint: trackFingerprint(session.seedTrack.name, session.seedTrack.singer),
          artist: primaryArtist(session.seedTrack.singer),
          weight: 10,
          isLove: true,
          lastPlayedAt: now,
        },
      ]
    } else if (weightedSeeds.length > 0) {
      anchorSeeds = pickAnchorSeeds(weightedSeeds, session.affinity, 3)
    }

    const seedNames = anchorSeeds.map((s) => s.musicInfo.name)
    const candidates: ScoredCandidate[] = []
    const learnedTagsFromBatch = new Map<string, number>()
    let degraded = false

    // 2. Route A & B: NetEase Co-occurrence Graph + SimiSong + Artist Top 50
    const resolvedAnchors: Array<{ seed: WeightedSeed; wySongId: string; wyArtistId?: string }> = []
    const excludeWyIds = new Set<string>()
    if (anchorSeeds.length > 0) {
      const resolutions = await Promise.all(
        anchorSeeds.map(async (seed) => ({
          seed,
          resolved: await this.graphClient.resolveWySong(seed.musicInfo),
        }))
      )
      for (const item of resolutions) {
        if (item.resolved?.wySongId) {
          resolvedAnchors.push({
            seed: item.seed,
            wySongId: item.resolved.wySongId,
            wyArtistId: item.resolved.wyArtistId,
          })
          excludeWyIds.add(item.resolved.wySongId)
        }
      }
    }

    if (resolvedAnchors.length > 0) {
      // Fetch simiPlaylist and simiSong concurrently for anchors
      const [simiPlResults, simiSongResults] = await Promise.all([
        Promise.all(resolvedAnchors.map((a) => this.graphClient.getSimiPlaylists(a.wySongId))),
        Promise.all(resolvedAnchors.slice(0, 2).map((a) => this.graphClient.getSimiSongs(a.wySongId))),
      ])

      // Flatten unique playlist IDs (up to 9 playlists across 3 seeds)
      const uniquePlaylists = new Map<string, { id: string; name: string }>()
      for (const list of simiPlResults) {
        for (const pl of list.slice(0, 3)) {
          if (!uniquePlaylists.has(pl.id)) uniquePlaylists.set(pl.id, pl)
        }
      }

      // Fetch trackIds + tags for all discovered playlists in parallel
      const playlistDetails = (
        await Promise.all([...uniquePlaylists.keys()].map((id) => this.graphClient.getPlaylistTrackIds(id)))
      ).filter((d): d is NonNullable<typeof d> => Boolean(d && d.trackIds.length > 0))

      if (playlistDetails.length > 0) {
        for (const pl of playlistDetails) {
          for (const tag of pl.tags) {
            learnedTagsFromBatch.set(tag, (learnedTagsFromBatch.get(tag) ?? 0) + 1)
          }
        }

        const cooccurRanked = rankCooccurringTrackIds(playlistDetails, excludeWyIds, 36)
        const hydrated = await this.graphClient.getSongsDetailBatch(cooccurRanked.map((c) => c.wySongId))
        const cooccurMap = new Map(cooccurRanked.map((c) => [c.wySongId, c]))

        for (const track of hydrated) {
          const entry = cooccurMap.get(track.meta.musicId)
          if (!entry) continue
          const fp = trackFingerprint(track.name, track.singer)
          const mainTag = entry.tags[0]
          candidates.push({
            musicInfo: track,
            fingerprint: fp,
            artist: primaryArtist(track.singer),
            baseScore: 3.5 + entry.score * 1.4,
            reason: {
              route: 'cooccur',
              label: entry.cooccurCount >= 2 ? `多歌单共现 · ${entry.cooccurCount}张` : '相似歌单推荐',
              detail: mainTag ? `${mainTag}` : undefined,
              sourcePlaylistId: entry.sourcePlaylistIds[0],
              tags: entry.tags.slice(0, 3),
              cooccurCount: entry.cooccurCount,
            },
          })
        }
      } else {
        degraded = true
      }

      // Secondary Route: simiSong
      for (let i = 0; i < simiSongResults.length; i++) {
        const seedName = resolvedAnchors[i]?.seed.musicInfo.name
        for (const track of simiSongResults[i]) {
          candidates.push({
            musicInfo: track,
            fingerprint: trackFingerprint(track.name, track.singer),
            artist: primaryArtist(track.singer),
            baseScore: 4.2,
            reason: {
              route: 'simi_song',
              label: seedName ? `与《${seedName}》相似` : '相似歌曲',
            },
          })
        }
      }

      // Artist Deep Cuts Route: pick 1-2 artists with wyArtistId
      const artistTargets = resolvedAnchors.filter((a) => a.wyArtistId).slice(0, 2)
      if (artistTargets.length) {
        const artistLists = await Promise.all(artistTargets.map((a) => this.graphClient.getArtistTopSongs(a.wyArtistId!)))
        for (let i = 0; i < artistLists.length; i++) {
          const artistDisplay = artistTargets[i].seed.musicInfo.singer.split(/[、/,&]/)[0]?.trim() || '常听歌手'
          for (const track of artistLists[i].slice(0, 25)) {
            const fp = trackFingerprint(track.name, track.singer)
            if (libraryFingerprints.has(fp) && session.mode === 'explore') continue
            candidates.push({
              musicInfo: track,
              fingerprint: fp,
              artist: primaryArtist(track.singer),
              baseScore: 3.8,
              reason: {
                route: 'artist_deep',
                label: `${artistDisplay} · 延伸曲目`,
              },
            })
          }
        }
      }
    }

    // 3. Route C: Familiar Rediscovery (high-affinity library tracks not played recently)
    if (session.mode !== 'explore' && session.mode !== 'seed' && weightedSeeds.length > 0) {
      const familiarPool = weightedSeeds
        .filter((s) => !session.affinity.sessionPlayedFingerprints.has(s.fingerprint))
        .slice(0, 40)
      for (const seed of familiarPool) {
        const recentTs = recentPlayedMap.get(seed.fingerprint) ?? 0
        const daysSince = recentTs ? (now - recentTs) / (24 * 60 * 60 * 1000) : 999
        // Prefer loved/high-play tracks that haven't been heard in the last few days
        const rediscoveryBonus = daysSince >= 14 ? 2.2 : daysSince >= 5 ? 1.0 : -1.5
        candidates.push({
          musicInfo: seed.musicInfo,
          fingerprint: seed.fingerprint,
          artist: seed.artist,
          baseScore: 3.4 + Math.min(2.5, seed.weight * 0.3) + rediscoveryBonus,
          reason: {
            route: 'familiar',
            label: daysSince >= 14 ? '久未重温' : '常听精选',
          },
        })
      }
    }

    // 4. Route D: Multi-platform Tag Exploration / Cold Start
    const candidateTags = this.resolveExplorationTags(session, snapshot.profile, learnedTagsFromBatch)
    const tagTargets = candidateTags.slice(0, candidates.length < batchSize ? 3 : 2)
    if (tagTargets.length > 0) {
      const tagResults = await Promise.all(tagTargets.map((tag) => this.graphClient.getTagDiscoveryTracks(tag)))
      for (let i = 0; i < tagResults.length; i++) {
        const tag = tagTargets[i]
        const { tracks, playlistId } = tagResults[i]
        const isCold = weightedSeeds.length < 3 && session.mode !== 'seed'
        for (const track of tracks) {
          candidates.push({
            musicInfo: track,
            fingerprint: trackFingerprint(track.name, track.singer),
            artist: primaryArtist(track.singer),
            baseScore: isCold ? 4.4 : 3.6,
            reason: {
              route: isCold ? 'cold_start' : 'tag_explore',
              label: isCold ? `风格电台 · ${tag}` : `风格探索 · ${tag}`,
              sourcePlaylistId: playlistId,
              tags: [tag],
            },
          })
        }
      }
    }

    // 5. Score, blend, filter, and diversify
    const picked = selectRoamBatch({
      mode: session.mode,
      candidates,
      batchSize,
      dislikeRules: snapshot.dislikeRules,
      libraryFingerprints,
      recentPlayedMap,
      profile: snapshot.profile,
      session: session.affinity,
      seedNames,
      now,
    })

    // Record picked tracks in session memory so subsequent batches never repeat & know their provenance
    for (const item of picked) {
      const fp = trackFingerprint(item.musicInfo.name, item.musicInfo.singer)
      const artist = primaryArtist(item.musicInfo.singer)
      session.affinity.sessionPlayedFingerprints.add(fp)
      if (artist) session.affinity.recentArtists.push(artist)
      if (item.reason.sourcePlaylistId) {
        session.affinity.recentPlaylists.push(item.reason.sourcePlaylistId)
        session.lastBatchPlaylistIds.set(fp, item.reason.sourcePlaylistId)
      }
      if (item.reason.tags?.length) {
        session.lastBatchTags.set(fp, item.reason.tags)
      }
    }
    if (session.affinity.recentArtists.length > 30) {
      session.affinity.recentArtists = session.affinity.recentArtists.slice(-30)
    }
    if (session.affinity.recentPlaylists.length > 20) {
      session.affinity.recentPlaylists = session.affinity.recentPlaylists.slice(-20)
    }
    this.trimSessionMemory(session)

    // Persist newly discovered tags softly to latest profile (never overwriting fresher feedback)
    if (learnedTagsFromBatch.size > 0 && weightedSeeds.length >= 3) {
      void this.persistDiscoveredTags(learnedTagsFromBatch, now).catch(() => {})
    }

    const seedSummary = this.buildSeedSummary(session, anchorSeeds, tagTargets)
    return {
      sessionId: session.id,
      mode: session.mode,
      tracks: picked,
      seedSummary,
      degraded,
    }
  }

  private resolveExplorationTags(
    session: RoamSession,
    profile: RoamProfileData,
    batchTags: Map<string, number>
  ): string[] {
    if (session.coldStartTags.length) return session.coldStartTags

    const BROAD_TAGS = new Set(['流行', '华语', '榜单', '网络歌曲', '影视原声'])
    const scores = new Map<string, number>()
    const now = Date.now()
    for (const [tag, entry] of Object.entries(profile.tagWeights ?? {})) {
      const s = entry.score * decayWeight(entry.updatedAt, now, 30)
      if (s > 0.1) scores.set(tag, (scores.get(tag) ?? 0) + s)
    }
    for (const [tag, count] of batchTags.entries()) {
      scores.set(tag, (scores.get(tag) ?? 0) + count * 0.8)
    }
    for (const [tag, boost] of session.affinity.tagBoosts.entries()) {
      scores.set(tag, (scores.get(tag) ?? 0) + boost)
    }

    const sorted = [...scores.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => {
        // Prefer specific genre/mood/language tags over overly generic buckets like "流行"
        const aSpecific = BROAD_TAGS.has(a[0]) ? 0.45 : 1
        const bSpecific = BROAD_TAGS.has(b[0]) ? 0.45 : 1
        return b[1] * bSpecific - a[1] * aSpecific
      })
      .map(([tag]) => tag)

    if (sorted.length) return sorted
    if (profile.preferredColdTags?.length) return profile.preferredColdTags
    return ['华语', '粤语', '民谣']
  }

  private async persistDiscoveredTags(
    discovered: Map<string, number>,
    now: number
  ): Promise<void> {
    await this.enqueueProfileWrite((profile) => {
      for (const [tag, count] of discovered.entries()) {
        const prev = profile.tagWeights[tag]
        const decayed = prev ? prev.score * decayWeight(prev.updatedAt, now, 30) : 0
        profile.tagWeights[tag] = {
          score: Math.min(8, Number((decayed + Math.min(1, count * 0.25)).toFixed(3))),
          updatedAt: now,
        }
      }
      return profile
    })
  }

  private buildSeedSummary(session: RoamSession, anchors: WeightedSeed[], tags: string[]): string {
    if (session.mode === 'seed' && session.seedTrack) {
      return `基于《${session.seedTrack.name}》开启单曲漫游`
    }
    if (anchors.length > 0) {
      const names = anchors
        .slice(0, 2)
        .map((a) => `《${a.musicInfo.name}》`)
        .join('、')
      return `基于你的常听口味（${names}等）生成`
    }
    if (tags.length > 0) {
      return `基于 ${tags.slice(0, 2).join(' · ')} 风格为你开启漫游`
    }
    return '正在为你探索精选曲目'
  }
}

let activeEnginePromise: Promise<RoamEngine> | null = null

export const initRoamEngine = (appDataPath: string, dataPort: RoamDataPort, graphCacheDb?: RoamGraphDbAdapter) => {
  activeEnginePromise = (
    graphCacheDb
      ? createDbRoamGraphCache(graphCacheDb)
      : createFileRoamGraphCache(join(appDataPath, 'roam-graph-cache.json'))
  ).then((cache) => new RoamEngine({ cache, dataPort }))
  return activeEnginePromise
}

export const getRoamEngine = async (): Promise<RoamEngine> => {
  if (!activeEnginePromise) {
    throw new Error('RoamEngine has not been initialized')
  }
  return activeEnginePromise
}

export const roamStart = async (req?: RoamStartRequest): Promise<RoamBatchResponse> => {
  return (await getRoamEngine()).start(req)
}

export const roamNextBatch = async (req: RoamNextBatchRequest): Promise<RoamBatchResponse> => {
  return (await getRoamEngine()).nextBatch(req)
}

export const roamFeedback = async (req: RoamFeedbackRequest): Promise<RoamFeedbackResponse> => {
  return (await getRoamEngine()).feedback(req)
}

export const roamGetProfile = async (): Promise<RoamProfileSummary> => {
  return (await getRoamEngine()).getProfileSummary()
}

export type { RoamTrackItem }
