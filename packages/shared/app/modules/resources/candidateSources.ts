import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { QUALITYS, SINGERS_RXP } from '@any-listen/common/constants'

import { trackCacheStore } from '../cache/trackCacheStore'
import { resolveDownloadedPlaybackUrl } from '../download/playbackAsset'
import { proxyServerState } from '../proxyServer/state'
import { minExpectedAudioBytes, parseIntervalSeconds } from './race'
import { findMusic as findMusicByExt } from './search/music'
import { resourceState, services } from './shared'
import { sourceDiagnostics, type SourceDiagnosticSnapshot } from './sourceDiagnostics'
import { scoreSource, type SourceStats } from './sourceScore'
import { getSourceScores, type SourceScoreStore } from './sourceScoreStore'
import { qualityRank } from './winnerCache'

export const CANDIDATE_PLATFORMS = ['wy', 'tx', 'kg', 'kw', 'mg'] as const
export type CandidatePlatform = (typeof CANDIDATE_PLATFORMS)[number]

export type TrackSourceCandidateStatus = AnyListen.IPCMusic.TrackSourceCandidateStatus
export type TrackSourceCandidate = AnyListen.IPCMusic.TrackSourceCandidate
export type TrackSourcePreference = AnyListen.IPCMusic.TrackSourcePreference
export type TrackSourceCandidatesResult = AnyListen.IPCMusic.TrackSourceCandidatesResult
export type SaveTrackSourcePreferenceParams = AnyListen.IPCMusic.SaveTrackSourcePreferenceParams

export interface TrackSourcePreferenceStoreData {
  version: 1
  entries: Record<string, TrackSourcePreference>
}

const MAX_PREFERENCE_ENTRIES = 5000
const CANDIDATE_SEARCH_TIMEOUT_MS = 4_000
const PREVIEW_BLOCK_WINDOW_MS = 30 * 60 * 1000
const PUNCTUATION_RE = /[\s\-_·.,!?'’"`~&/\\()（）[\]【】<>|，。！？：；、]+/g

const normalizeToken = (input: string): string =>
  input.normalize('NFKC').toLowerCase().replace(PUNCTUATION_RE, '').trim()

/**
 * Computes a deterministic, platform-independent fingerprint for a track.
 * Preserves version markers (e.g. Live / Remix / Instrumental) in the normalized title
 * while normalizing punctuation, whitespace, and multi-artist ordering.
 */
export const normalizeTrackFingerprint = (track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>): string => {
  const title = normalizeToken(track.name ?? '')
  const rawSinger = (track.singer ?? '').trim()
  const singers = rawSinger
    ? rawSinger
        .split(SINGERS_RXP)
        .map((s) => normalizeToken(s))
        .filter((s) => s.length > 0)
        .sort((a, b) => a.localeCompare(b))
    : []
  const uniqueSingers = [...new Set(singers)]
  return `${title}::${uniqueSingers.join('|')}`
}

const isValidPreference = (value: unknown): value is TrackSourcePreference => {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.fingerprint === 'string' &&
    rec.fingerprint.length > 0 &&
    typeof rec.platform === 'string' &&
    rec.platform.length > 0 &&
    typeof rec.musicId === 'string' &&
    rec.musicId.length > 0 &&
    typeof rec.name === 'string' &&
    typeof rec.singer === 'string' &&
    typeof rec.updatedAt === 'number' &&
    Number.isFinite(rec.updatedAt)
  )
}

const parsePersistedPreferences = (raw: unknown): Record<string, TrackSourcePreference> => {
  if (!raw || typeof raw !== 'object') return {}
  const record = raw as Record<string, unknown>
  const entriesObj =
    record.entries && typeof record.entries === 'object' ? (record.entries as Record<string, unknown>) : record
  const out: Record<string, TrackSourcePreference> = {}
  for (const [key, value] of Object.entries(entriesObj)) {
    if (!isValidPreference(value)) continue
    out[key] = {
      fingerprint: value.fingerprint,
      platform: value.platform,
      musicId: value.musicId,
      name: value.name,
      singer: value.singer,
      albumName: typeof value.albumName === 'string' ? value.albumName : '',
      interval: typeof value.interval === 'string' ? value.interval : null,
      ...(value.musicInfo && typeof value.musicInfo === 'object' ? { musicInfo: value.musicInfo } : {}),
      updatedAt: value.updatedAt,
    }
  }
  return out
}

/**
 * Local-only, crash-safe per-track source preference store.
 * Zero server dependency: works identically in standalone Desktop and local Web data directory.
 */
export class TrackSourcePreferenceStore {
  private readonly entries = new Map<string, TrackSourcePreference>()
  private readonly save?: (data: TrackSourcePreferenceStoreData) => void | Promise<void>
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(
    initialData?: unknown,
    save?: (data: TrackSourcePreferenceStoreData) => void | Promise<void>
  ) {
    this.save = save
    const parsed = parsePersistedPreferences(initialData)
    for (const [key, value] of Object.entries(parsed)) {
      this.entries.set(key, value)
    }
    this.evictIfNeeded()
  }

  private evictIfNeeded(): void {
    if (this.entries.size <= MAX_PREFERENCE_ENTRIES) return
    const sorted = [...this.entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
    const excess = this.entries.size - MAX_PREFERENCE_ENTRIES
    for (let i = 0; i < excess; i++) {
      this.entries.delete(sorted[i][0])
    }
  }

  getByFingerprint(fingerprint: string): TrackSourcePreference | null {
    if (!fingerprint) return null
    const found = this.entries.get(fingerprint)
    return found ? { ...found, musicInfo: found.musicInfo ? structuredClone(found.musicInfo) : undefined } : null
  }

  get(track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>): TrackSourcePreference | null {
    return this.getByFingerprint(normalizeTrackFingerprint(track))
  }

  savePreference(params: SaveTrackSourcePreferenceParams, now = Date.now()): TrackSourcePreference {
    const fingerprint = normalizeTrackFingerprint(params.track)
    const candidate = params.candidate
    const pref: TrackSourcePreference = {
      fingerprint,
      platform: candidate.meta.source,
      musicId: candidate.meta.musicId || candidate.id,
      name: candidate.name,
      singer: candidate.singer,
      albumName: candidate.meta.albumName ?? '',
      interval: candidate.interval ?? null,
      musicInfo: structuredClone(candidate),
      updatedAt: now,
    }
    this.entries.set(fingerprint, pref)
    this.evictIfNeeded()
    void this.flush().catch(() => {
      /* Storage failures must never interrupt playback. */
    })
    return { ...pref, musicInfo: pref.musicInfo ? structuredClone(pref.musicInfo) : undefined }
  }

  clearByFingerprint(fingerprint: string): boolean {
    if (!fingerprint || !this.entries.has(fingerprint)) return false
    this.entries.delete(fingerprint)
    void this.flush().catch(() => {
      /* Storage failures must never interrupt playback. */
    })
    return true
  }

  clear(track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>): boolean {
    return this.clearByFingerprint(normalizeTrackFingerprint(track))
  }

  listAll(): TrackSourcePreference[] {
    return [...this.entries.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((item) => ({ ...item, musicInfo: item.musicInfo ? structuredClone(item.musicInfo) : undefined }))
  }

  toJSON(): TrackSourcePreferenceStoreData {
    return {
      version: 1,
      entries: Object.fromEntries(this.entries.entries()),
    }
  }

  flush(): Promise<void> {
    const snapshot = this.toJSON()
    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        await this.save?.(snapshot)
      })
    return this.writeQueue
  }
}

export const createFileTrackSourcePreferenceStore = async (
  filePath: string
): Promise<TrackSourcePreferenceStore> => {
  let data: unknown = {}
  try {
    data = JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    /* Missing or corrupt file recovers cleanly as empty. */
  }
  const save = async (next: TrackSourcePreferenceStoreData) => {
    const temp = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(temp, JSON.stringify(next), 'utf8')
    await rename(temp, filePath)
  }
  return new TrackSourcePreferenceStore(data, save)
}

let activeStoreInstance = new TrackSourcePreferenceStore()
let activeStorePromise: Promise<TrackSourcePreferenceStore> = Promise.resolve(activeStoreInstance)

export const initTrackSourcePreferences = (appDataPath: string): Promise<TrackSourcePreferenceStore> => {
  activeStorePromise = createFileTrackSourcePreferenceStore(
    join(appDataPath, 'track-source-preferences.json')
  ).then((store) => {
    activeStoreInstance = store
    return store
  })
  return activeStorePromise
}

export const getTrackSourcePreferenceStore = (): Promise<TrackSourcePreferenceStore> => activeStorePromise

/** Synchronous lookup against the active loaded preference store (for hot playback resolution paths). */
export const getTrackSourcePreferenceSync = (
  track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>
): TrackSourcePreference | null => activeStoreInstance.get(track)

export const getTrackSourcePreference = async (
  track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>
): Promise<TrackSourcePreference | null> => {
  const store = await getTrackSourcePreferenceStore()
  return store.get(track)
}

export const saveTrackSourcePreference = async (
  params: SaveTrackSourcePreferenceParams
): Promise<TrackSourcePreference> => {
  const store = await getTrackSourcePreferenceStore()
  const saved = store.savePreference(params)
  await store.flush()
  return saved
}

export const clearTrackSourcePreference = async (
  track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>
): Promise<boolean> => {
  const store = await getTrackSourcePreferenceStore()
  const cleared = store.clear(track)
  if (cleared) await store.flush()
  return cleared
}

interface MusicUrlCandidateMeta {
  scriptId: string
  sourceScriptId?: string
  extensionId: string
  sourceId: string
  qualities?: string[]
}

interface SearchSourceMeta {
  id: string
  name: string
  extensionId: string
}

export interface ListTrackSourceCandidatesDeps {
  getEnabledMusicUrlCandidates?: () => Promise<MusicUrlCandidateMeta[]>
  getSearchSources?: () => SearchSourceMeta[]
  searchTrackOnSource?: (params: {
    extensionId: string
    source: string
    name: string
    singer: string
    albumName: string
    interval: string | null
  }) => Promise<AnyListen.Music.MusicInfoOnline | null>
  getSourceScoreStore?: () => Promise<SourceScoreStore>
  getDiagnosticsSnapshot?: () => SourceDiagnosticSnapshot
  getPreferenceStore?: () => Promise<TrackSourcePreferenceStore>
  isTrackCached?: (track: AnyListen.Music.MusicInfoOnline) => Promise<boolean> | boolean
  now?: () => number
  searchTimeoutMs?: number
}

const withTimeoutNull = <T>(promise: Promise<T | null>, ms: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer)
    }),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms)
    }),
  ])
}

const defaultIsTrackCached = async (track: AnyListen.Music.MusicInfoOnline): Promise<boolean> => {
  const downloaded = await resolveDownloadedPlaybackUrl(track).catch(() => null)
  if (downloaded) return true

  const trackKey = `${track.meta.source}:${track.meta.musicId || track.id}`
  const minBytes = minExpectedAudioBytes(track.interval, { platform: track.meta.source })
  const cache = proxyServerState.sharedCache
  for (const entry of cache.entries.values()) {
    if (entry.status !== 'complete') continue
    if (entry.meta?.trackKey !== trackKey) continue
    if (minBytes > 0 && entry.bytesWritten < minBytes) continue
    return true
  }
  const bundle = trackCacheStore.getBundle(trackKey)
  if (bundle && bundle.audioKeys.length > 0) {
    for (const audioKey of bundle.audioKeys) {
      const entry = cache.entries.get(audioKey)
      if (entry && entry.status === 'complete' && (minBytes <= 0 || entry.bytesWritten >= minBytes)) {
        return true
      }
    }
  }
  return false
}

const collectQualities = (
  track: AnyListen.Music.MusicInfoOnline,
  platformUrlSources: MusicUrlCandidateMeta[]
): { qualitys: string[]; bestQuality: string | null } => {
  const trackQualities = Object.keys(track.meta.qualitys ?? {}).filter((q) => qualityRank(q) >= 0)
  const sourceQualities = new Set<string>()
  let hasWildcardSource = false

  for (const src of platformUrlSources) {
    if (src.qualities == null) {
      hasWildcardSource = true
    } else {
      for (const q of src.qualities) {
        if (qualityRank(q) >= 0) sourceQualities.add(q)
      }
    }
  }

  let merged: string[]
  if (trackQualities.length > 0 && !hasWildcardSource && sourceQualities.size > 0) {
    const intersection = trackQualities.filter((q) => sourceQualities.has(q))
    merged = intersection.length > 0 ? intersection : trackQualities
  } else if (trackQualities.length > 0) {
    merged = trackQualities
  } else if (sourceQualities.size > 0) {
    merged = [...sourceQualities]
  } else if (hasWildcardSource) {
    merged = ['128k', '320k']
  } else {
    merged = []
  }

  const deduped = [...new Set(merged)].sort((a, b) => qualityRank(b) - qualityRank(a))
  const bestQuality = deduped.length > 0 ? deduped[0] : null
  return { qualitys: deduped, bestQuality }
}

const median = (values: number[]): number | null => {
  const clean = values.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b)
  if (!clean.length) return null
  const mid = Math.floor(clean.length / 2)
  return clean.length % 2 === 1 ? Math.round(clean[mid]) : Math.round((clean[mid - 1] + clean[mid]) / 2)
}

const computePlatformMetrics = (
  platform: string,
  platformUrlSources: MusicUrlCandidateMeta[],
  scoreStore: SourceScoreStore,
  diagSnapshot: SourceDiagnosticSnapshot,
  now: number
): { latencyMs: number | null; healthScore: number; previewBlocked: boolean } => {
  if (!platformUrlSources.length) {
    return { latencyMs: null, healthScore: 0, previewBlocked: false }
  }

  const latencies: number[] = []
  const scores: number[] = []
  const scriptIds = new Set<string>()
  const extIds = new Set<string>()
  let cooledDownCount = 0

  for (const src of platformUrlSources) {
    scriptIds.add(src.scriptId)
    extIds.add(src.extensionId)
    const qualitiesToCheck = src.qualities?.length ? src.qualities : (['320k', '128k'] as const)
    let bestSrcScore = 0
    let anyActive = false
    let bestStats: SourceStats | undefined

    for (const q of qualitiesToCheck) {
      const dim = {
        extensionId: src.extensionId,
        sourceId: src.sourceScriptId ?? src.sourceId,
        platform,
        quality: q,
      }
      const stats = scoreStore.get(dim)
      const prior = scoreStore.getPlatformPrior(dim)
      const s = scoreSource(stats, now, {}, prior)
      if (s > bestSrcScore) {
        bestSrcScore = s
        bestStats = stats
      }
      if ((stats.cooldownUntil ?? 0) <= now) {
        anyActive = true
      }
      if (stats.latencySamplesMs && stats.latencySamplesMs.length > 0) {
        const med = median(stats.latencySamplesMs)
        if (med !== null) latencies.push(med)
      } else if (stats.latencySamples > 0) {
        latencies.push(Math.round(stats.latencyTotalMs / stats.latencySamples))
      }
    }

    if (!anyActive && bestStats && bestStats.attempts > 0) {
      cooledDownCount++
    }
    scores.push(bestSrcScore)
  }

  // Inspect recent diagnostics for preview interception on this platform's scripts.
  const cutoff = now - PREVIEW_BLOCK_WINDOW_MS
  let recentPreviewBlocks = 0
  let recentAudioSuccesses = 0
  for (const ev of diagSnapshot.events) {
    if (ev.at < cutoff) continue
    const matchesScript = ev.sourceId != null && scriptIds.has(ev.sourceId)
    const matchesExt = ev.sourceId == null && ev.extensionId != null && extIds.has(ev.extensionId)
    if (!matchesScript && !matchesExt) continue
    if (ev.previewIntercepted) {
      recentPreviewBlocks++
    } else if (ev.stage === 'audio' && ev.ok) {
      recentAudioSuccesses++
    }
  }

  const healthScore = scores.length
    ? Number(Math.max(0, Math.min(1, Math.max(...scores))).toFixed(3))
    : 0
  const latencyMs = median(latencies)
  const previewBlocked =
    recentPreviewBlocks > 0 && (recentAudioSuccesses === 0 || cooledDownCount === platformUrlSources.length)

  return { latencyMs, healthScore, previewBlocked }
}

const STATUS_SORT_RANK: Record<TrackSourceCandidateStatus, number> = {
  cached: 0,
  ready: 1,
  preview_blocked: 2,
  unavailable: 3,
}

/**
 * Discovers all available candidate versions of `musicInfo` across platforms
 * (`wy`, `tx`, `kg`, `kw`, `mg`, plus `musicInfo.meta.source` if non-standard),
 * enriched with available qualities, latency, health score, cache state, preview-block
 * status, and saved preference markers.
 */
export const listTrackSourceCandidates = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  deps: ListTrackSourceCandidatesDeps = {}
): Promise<TrackSourceCandidatesResult> => {
  const now = deps.now ? deps.now() : Date.now()
  const searchTimeoutMs = deps.searchTimeoutMs ?? CANDIDATE_SEARCH_TIMEOUT_MS
  const fingerprint = normalizeTrackFingerprint(musicInfo)

  const [allUrlCandidates, scoreStore, prefStore] = await Promise.all([
    deps.getEnabledMusicUrlCandidates
      ? deps.getEnabledMusicUrlCandidates()
      : services.extensionSerive?.getEnabledMusicUrlCandidates().catch(() => []) ?? Promise.resolve([]),
    deps.getSourceScoreStore ? deps.getSourceScoreStore() : getSourceScores(),
    deps.getPreferenceStore ? deps.getPreferenceStore() : getTrackSourcePreferenceStore(),
  ])

  const diagSnapshot = deps.getDiagnosticsSnapshot ? deps.getDiagnosticsSnapshot() : sourceDiagnostics.snapshot()
  const preference = prefStore.getByFingerprint(fingerprint)
  const searchSources = deps.getSearchSources ? deps.getSearchSources() : (resourceState.resources.musicSearch ?? [])
  const searchFn = deps.searchTrackOnSource ?? findMusicByExt
  const checkCached = deps.isTrackCached ?? defaultIsTrackCached

  const currentPlatform = musicInfo.meta.source
  const currentMusicId = musicInfo.meta.musicId || musicInfo.id
  const targetPlatforms = new Set<string>([...CANDIDATE_PLATFORMS, currentPlatform])

  // Map search sources by platform (excluding current platform, which we already have).
  const altSearchByPlatform = new Map<string, SearchSourceMeta>()
  for (const src of searchSources) {
    if (!targetPlatforms.has(src.id) || src.id === currentPlatform) continue
    if (!altSearchByPlatform.has(src.id)) {
      altSearchByPlatform.set(src.id, src)
    }
  }

  // Concurrently search alternative platforms with per-platform timeout.
  const altTracks = new Map<string, AnyListen.Music.MusicInfoOnline>()
  await Promise.allSettled(
    [...altSearchByPlatform.entries()].map(async ([platform, src]) => {
      const queries: Array<{ name: string; singer: string }> = [
        { name: musicInfo.name, singer: musicInfo.singer },
      ]
      if (musicInfo.name.includes('-')) {
        const [a, b] = musicInfo.name.split('-').map((v) => v.trim())
        if (a && b) queries.push({ name: a, singer: b }, { name: b, singer: a })
      }
      for (const query of queries) {
        const found = await withTimeoutNull(
          searchFn({
            extensionId: src.extensionId,
            source: src.id,
            name: query.name,
            singer: query.singer,
            albumName: musicInfo.meta.albumName ?? '',
            interval: musicInfo.interval ?? null,
          }).catch(() => null),
          searchTimeoutMs
        )
        if (found) {
          altTracks.set(platform, found)
          return
        }
      }
    })
  )

  // If the user has a saved preference whose musicInfo wasn't returned by live search (e.g., offline),
  // keep it available in the candidate list so the user can always see/switch back to it!
  if (
    preference?.musicInfo &&
    preference.platform !== currentPlatform &&
    !altTracks.has(preference.platform)
  ) {
    altTracks.set(preference.platform, preference.musicInfo)
  }

  // Assemble candidate tracks: current track + discovered alternative platform tracks.
  const candidateTracks: AnyListen.Music.MusicInfoOnline[] = [musicInfo, ...altTracks.values()]

  const built = await Promise.all(
    candidateTracks.map(async (track): Promise<TrackSourceCandidate> => {
      const platform = track.meta.source
      const musicId = track.meta.musicId || track.id
      const platformUrlSources = allUrlCandidates.filter((c) => c.sourceId === platform)
      const { qualitys, bestQuality } = collectQualities(track, platformUrlSources)
      const { latencyMs, healthScore, previewBlocked } = computePlatformMetrics(
        platform,
        platformUrlSources,
        scoreStore,
        diagSnapshot,
        now
      )
      const isCached = await Promise.resolve(checkCached(track)).catch(() => false)

      let status: TrackSourceCandidateStatus
      if (isCached) {
        status = 'cached'
      } else if (platformUrlSources.length === 0) {
        status = 'unavailable'
      } else if (previewBlocked) {
        status = 'preview_blocked'
      } else {
        status = 'ready'
      }

      const isCurrent = platform === currentPlatform && musicId === currentMusicId
      const isPreferred =
        preference != null &&
        preference.platform === platform &&
        (preference.musicId === musicId || !preference.musicId)

      return {
        platform,
        musicId,
        name: track.name,
        singer: track.singer,
        albumName: track.meta.albumName ?? '',
        interval: track.interval ?? null,
        durationSec: parseIntervalSeconds(track.interval),
        qualitys,
        bestQuality,
        latencyMs,
        healthScore,
        isCurrent,
        isPreferred,
        status,
        musicInfo: track,
      }
    })
  )

  // Sort: current first, then preferred, then by status rank (cached -> ready -> preview_blocked -> unavailable),
  // then healthScore desc, bestQuality rank desc, latencyMs asc.
  built.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1
    if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1
    const statusDiff = STATUS_SORT_RANK[a.status] - STATUS_SORT_RANK[b.status]
    if (statusDiff !== 0) return statusDiff
    if (b.healthScore !== a.healthScore) return b.healthScore - a.healthScore
    const qDiff = qualityRank(b.bestQuality) - qualityRank(a.bestQuality)
    if (qDiff !== 0) return qDiff
    const latA = a.latencyMs ?? Number.MAX_SAFE_INTEGER
    const latB = b.latencyMs ?? Number.MAX_SAFE_INTEGER
    if (latA !== latB) return latA - latB
    const idxA = (QUALITYS as readonly string[]).length + CANDIDATE_PLATFORMS.indexOf(a.platform as CandidatePlatform)
    const idxB = (QUALITYS as readonly string[]).length + CANDIDATE_PLATFORMS.indexOf(b.platform as CandidatePlatform)
    return idxA - idxB
  })

  return {
    fingerprint,
    candidates: built,
    preference,
  }
}
