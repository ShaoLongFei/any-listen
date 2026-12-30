import { QUALITYS } from '@any-listen/common/constants'
import { getFileType } from '@any-listen/common/tools'

import { getSettings } from '../../common'
import { minExpectedAudioBytes, parseIntervalSeconds, raceMusicUrls } from './race'
import { services } from './shared'
import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { getSourceScores } from './sourceScoreStore'
import { recordSourceAttempt, selectSourceCandidates, type SourceCandidate } from './sourceScore'
import { findMusic, findMusicAlternatives } from './tools'
import { allowedUrl, buildExtSourceId, getExtSource } from './utils'
import type { PreparedAudio } from './prepare'
import { preparationKey, recoveredHigherTrackWinner, recoveredWinner, writeWinnerToCache } from './winnerCache'

export const getMusicUrlByExtensionSource = async ({
  extensionId,
  source,
  musicInfo,
  quality,
  type,
}: {
  extensionId: string
  source: string
  musicInfo: AnyListen.Music.MusicInfoOnline
  quality?: string
  type?: AnyListen.Music.FileType
}): Promise<AnyListen.IPCExtension.MusicUrlInfo> => {
  return services.extensionSerive
    .resourceAction('musicUrl', {
      extensionId,
      source,
      musicInfo,
      quality,
      type,
    })
    .then((result) => {
      // console.log(result)
      if (!result.url) throw new Error('Get music url failed')
      if (!allowedUrl(result.url)) throw new Error('Get music url failed, url not allowed')
      return result
    })
}

const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.finally(() => { if (timer) clearTimeout(timer) }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms)
    }),
  ])
}

const handleGetMusicUrlLegacy = async (
  {
    musicInfo,
    quality,
    type,
  }: {
    musicInfo: AnyListen.Music.MusicInfoOnline
    quality?: string
    type?: AnyListen.Music.FileType
  },
  excludeList: string[] = []
): Promise<AnyListen.IPCExtension.MusicUrlInfo> => {
  const source = getExtSource('musicUrl', excludeList, musicInfo.meta.source)
  if (!source) throw new Error('Get url failed, no source')
  return withTimeout(
    getMusicUrlByExtensionSource({
      extensionId: source.extensionId,
      source: source.id,
      musicInfo,
      quality,
      type,
    }),
    10_000,
    'Get music url source timeout'
  ).catch(async (e) => {
    console.error(e)
    excludeList.push(buildExtSourceId(source.extensionId, source.id))
    return handleGetMusicUrlLegacy({ musicInfo, quality, type }, excludeList)
  })
}

const URGENT_PRIMARY_LIMIT = 3
const URGENT_HEDGE_LIMIT = 2
const URGENT_HEDGE_DELAY_MS = 1500
const BACKGROUND_PRIMARY_LIMIT = 3

const LOSSLESS_TIERS = new Set(['wav', 'flac', 'flac24bit', 'dolby', 'master'])
const STANDARD_FALLBACK_TIERS = new Set(['128k', '320k', 'flac', 'flac24bit', 'dolby', 'master'])

const raceTrackPlatform = async ({
  musicInfo,
  quality,
  type,
  signal,
  traceId,
  requestKey,
  allCandidates,
  store,
  urgent = true,
  hedgeDelayMs = URGENT_HEDGE_DELAY_MS,
  expectedInterval,
  onBuffering,
  throttle,
}: {
  musicInfo: AnyListen.Music.MusicInfoOnline
  quality?: string
  type?: AnyListen.Music.FileType
  signal?: AbortSignal
  traceId?: string
  requestKey: string
  allCandidates: Awaited<ReturnType<typeof services.extensionSerive.getEnabledMusicUrlCandidates>>
  store: Awaited<ReturnType<typeof getSourceScores>>
  urgent?: boolean
  hedgeDelayMs?: number
  expectedInterval?: string | null
  onBuffering?: (bytes: number) => void
  throttle?: (bytes: number) => Promise<void>
}) => {
  const sourceList = allCandidates.filter(source => source.sourceId === musicInfo.meta.source)
  const requested = quality ?? '128k'
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const allEligibleTiers = [requested, ...lower].filter(q => sourceList.some(s => supports(s, q)))
  if (!allEligibleTiers.length) throw new Error('No eligible audio quality')

  const tiersToTry: string[] = [allEligibleTiers[0]]
  const seenScriptIds = new Set(sourceList.filter(s => supports(s, allEligibleTiers[0])).map(s => s.scriptId))
  for (const tier of allEligibleTiers.slice(1)) {
    if (!STANDARD_FALLBACK_TIERS.has(tier)) continue
    const tierScripts = sourceList.filter(s => supports(s, tier))
    const hasNewSource = tierScripts.some(s => !seenScriptIds.has(s.scriptId))
    const steppingDownFromLossless = LOSSLESS_TIERS.has(tiersToTry[tiersToTry.length - 1])
    if (hasNewSource || steppingDownFromLossless) {
      tiersToTry.push(tier)
      for (const s of tierScripts) seenScriptIds.add(s.scriptId)
    }
  }

  const effectiveInterval = expectedInterval || musicInfo.interval
  const expectedSeconds = parseIntervalSeconds(effectiveInterval)
  const minBytes = minExpectedAudioBytes(effectiveInterval, { platform: musicInfo.meta.source })
  const trace = traceId && /^[a-zA-Z0-9_-]{1,64}$/.test(traceId) ? traceId : createTraceId()
  const selectionMode = urgent ? 'urgent' : 'background'
  const primaryLimit = urgent ? URGENT_PRIMARY_LIMIT : BACKGROUND_PRIMARY_LIMIT

  const pickForTier = (tier: string, limit: number, excludeScriptIds?: Set<string>) => {
    const eligible = sourceList.filter(s => supports(s, tier) && !excludeScriptIds?.has(s.scriptId))
    const sources = eligible.map((source): SourceCandidate => ({
      id: source.scriptId,
      extensionId: source.extensionId,
      sourceId: source.sourceScriptId ?? source.sourceId,
      platform: musicInfo.meta.source,
      quality: tier,
    }))
    const statsById = new Map(sources.map(c => [c.id, store.get(c)]))
    const priorById = new Map<string, ReturnType<typeof store.get>>()
    for (const c of sources) {
      const prior = store.getPlatformPrior(c)
      if (prior) priorById.set(c.id, prior)
    }
    return selectSourceCandidates(sources, statsById, undefined, limit, undefined, {
      mode: selectionMode,
      priorById,
      allowCooldownEscape: urgent,
    })
  }

  const runTierWave = async (
    entries: Array<{ candidate: SourceCandidate; tier: string; delayMs?: number }>
  ): Promise<PreparedAudio> => {
    const entryByKey = new Map(entries.map(e => [`${e.candidate.id}@${e.tier}`, e]))
    const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
      const wonTier = typeof metadata.qualityTier === 'string' ? metadata.qualityTier : tiersToTry[0]
      const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
      return { ...result, ...await writeWinnerToCache(result.url, stream, {
        ...metadata, requestKey, id: musicInfo.id, trackKey: `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`,
        source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
        name: musicInfo.name, singer: musicInfo.singer, minBytes, expectedSeconds,
        version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
        quality: result.quality ?? wonTier, signal, throttle, onBuffering,
      }) }
    }

    return raceMusicUrls(
      entries.map(({ candidate, tier, delayMs }) => ({
        id: `${candidate.id}@${tier}`,
        delayMs,
        meta: { qualityTier: tier, scriptId: candidate.id },
        run: () =>
          services.extensionSerive.resolveMusicUrlByScriptId({
            scriptId: candidate.id,
            musicInfo,
            quality: tier,
            type: getFileType(tier),
          }),
      })),
      {
        signal,
        limit: entries.length,
        minBytes,
        expectedSeconds,
        trackName: musicInfo.name,
        platform: musicInfo.meta.source,
        onAttempt: ({ candidateId, stage, firstByteMs }) => {
          const entry = entryByKey.get(candidateId)
          if (!entry) return
          const source = entry.candidate
          const at = Date.now()
          const event = { traceId: trace, at, extensionId: source.extensionId, sourceId: source.id }
          if (stage === 'request') sourceDiagnostics.record({ ...event, stage })
          else if (stage === 'first-byte') {
            sourceDiagnostics.record({ ...event, stage, durationMs: firstByteMs })
            sourceDiagnostics.record({ ...event, stage: 'winner' })
          } else {
            store.update(source, previous => recordSourceAttempt(previous, stage, at, firstByteMs))
            sourceDiagnostics.record({ ...event, stage: stage === 'success' ? 'audio' : stage === 'interrupted' ? 'interrupted' : stage === 'canceled' ? 'loser' : 'error', ok: stage === 'success' })
          }
        },
        prepare,
      }
    ) as Promise<PreparedAudio>
  }

  let lastError: unknown
  // Urgent mode: race primary high quality first, and hedge with 2 fallback-quality lanes after hedgeDelayMs
  // (or immediately if all primary candidates fail early) so playback starts quickly without wasting low-quality hits.
  let startIndex = 0
  if (urgent && tiersToTry.length >= 2) {
    const primaryTier = tiersToTry[0]
    const hedgeTier = tiersToTry[1]
    const primaryPicked = pickForTier(primaryTier, primaryLimit)
    const primaryIds = new Set(primaryPicked.map(c => c.id))
    let hedgePicked = pickForTier(hedgeTier, URGENT_HEDGE_LIMIT, primaryIds)
    if (hedgePicked.length < URGENT_HEDGE_LIMIT) {
      const extra = pickForTier(hedgeTier, URGENT_HEDGE_LIMIT - hedgePicked.length).filter(
        c => !hedgePicked.some(h => h.id === c.id)
      )
      hedgePicked = [...hedgePicked, ...extra]
    }
    const wave = [
      ...primaryPicked.map(candidate => ({ candidate, tier: primaryTier })),
      ...hedgePicked.map(candidate => ({ candidate, tier: hedgeTier, delayMs: hedgeDelayMs })),
    ]
    if (wave.length) {
      try {
        return await runTierWave(wave)
      } catch (err) {
        lastError = err
        signal?.throwIfAborted()
      }
      startIndex = 2
    }
  }

  for (let i = startIndex; i < tiersToTry.length; i++) {
    signal?.throwIfAborted()
    const tier = tiersToTry[i]
    const picked = pickForTier(tier, primaryLimit)
    if (!picked.length) continue
    try {
      return await runTierWave(picked.map(candidate => ({ candidate, tier })))
    } catch (err) {
      lastError = err
      signal?.throwIfAborted()
    }
  }
  throw lastError ?? new Error('No eligible audio quality')
}

export const prepareMusicUrl = async ({
  musicInfo,
  quality,
  type,
  signal,
  traceId,
  urgent = true,
  hedgeDelayMs,
  onBuffering,
  throttle,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  quality?: string
  type?: AnyListen.Music.FileType
  signal?: AbortSignal
  scope?: string
  traceId?: string
  urgent?: boolean
  hedgeDelayMs?: number
  onBuffering?: (bytes: number) => void
  throttle?: (bytes: number) => Promise<void>
}) => {
  const racing = getSettings()['player.sourceRacing']
  const allCandidates = racing ? await services.extensionSerive.getEnabledMusicUrlCandidates() : []
  const sourceList = allCandidates.filter(source => source.sourceId === musicInfo.meta.source)
  const requested = quality ?? '128k'
  const trackKey = `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const tier = [requested, ...lower].find(q => sourceList.some(s => supports(s, q)))
  const eligible = tier ? sourceList.filter(s => supports(s, tier)) : []
  const versions = eligible.map(s => JSON.stringify([s.scriptId, s.extensionVersion, tier])).sort()
  const requestKey = preparationKey(musicInfo, quality, versions)
  const expectedSeconds = parseIntervalSeconds(musicInfo.interval)
  const minBytes = minExpectedAudioBytes(musicInfo.interval, { platform: musicInfo.meta.source })
  // Use the conservative base floor when validating existing cache entries (may come from cross-platform fallback).
  const cacheMinBytes = minExpectedAudioBytes(musicInfo.interval)
  const cached = recoveredWinner(requestKey, cacheMinBytes) ?? recoveredHigherTrackWinner(trackKey, requested, cacheMinBytes)
  if (cached) return cached
  const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
    const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
    return { ...result, ...await writeWinnerToCache(result.url, stream, {
      ...metadata, requestKey, id: musicInfo.id, trackKey,
      source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
      name: musicInfo.name, singer: musicInfo.singer, minBytes, expectedSeconds,
      version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
      quality: result.quality ?? quality, signal, throttle, onBuffering,
    }) }
  }
  // Single-source prefetch uses the same media check and transfers the opened body to the writer.
  if (!racing) {
    return raceMusicUrls([{ id: 'legacy', run: () => handleGetMusicUrlLegacy({ musicInfo, quality, type }) }],
      { signal, minBytes, expectedSeconds, trackName: musicInfo.name, platform: musicInfo.meta.source, prepare }) as Promise<PreparedAudio>
  }
  const store = await getSourceScores()
  try {
    return await raceTrackPlatform({
      musicInfo, quality, type, signal, traceId, requestKey, allCandidates, store, urgent, hedgeDelayMs, expectedInterval: musicInfo.interval, onBuffering, throttle,
    })
  } catch (err) {
    signal?.throwIfAborted()
    try {
      return await findMusicAlternatives(musicInfo, (altTrack) => {
        signal?.throwIfAborted()
        return raceTrackPlatform({
          musicInfo: altTrack, quality, type, signal, traceId, requestKey, allCandidates, store, urgent, hedgeDelayMs, expectedInterval: musicInfo.interval, onBuffering, throttle,
        })
      })
    } catch {
      throw err
    }
  }
}

export const getMusicUrl = async (data: {
  musicInfo: AnyListen.Music.MusicInfo
  quality?: string
  type?: AnyListen.Music.FileType
}): Promise<AnyListen.IPCExtension.MusicUrlInfo> => {
  // This is the original direct playback/refresh path after host preparation fails.
  return findMusic(data.musicInfo, musicInfo => handleGetMusicUrlLegacy({ musicInfo, quality: data.quality, type: data.type }))
}
