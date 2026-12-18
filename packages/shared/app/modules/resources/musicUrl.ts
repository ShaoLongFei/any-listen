import { QUALITYS } from '@any-listen/common/constants'
import { getFileType } from '@any-listen/common/tools'

import { getSettings } from '../../common'
import { minExpectedAudioBytes, raceMusicUrls } from './race'
import { services } from './shared'
import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { getSourceScores } from './sourceScoreStore'
import { recordSourceAttempt, selectSourceCandidates, type SourceCandidate } from './sourceScore'
import { findMusic, findMusicAlternatives } from './tools'
import { allowedUrl, buildExtSourceId, getExtSource } from './utils'
import type { PreparedAudio } from './prepare'
import { preparationKey, recoveredWinner, writeWinnerToCache } from './winnerCache'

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

const RACING_CANDIDATE_LIMIT = 8

const raceTrackPlatform = async ({
  musicInfo,
  quality,
  type,
  signal,
  traceId,
  requestKey,
  allCandidates,
  store,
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
  onBuffering?: (bytes: number) => void
  throttle?: (bytes: number) => Promise<void>
}) => {
  const sourceList = allCandidates.filter(source => source.sourceId === musicInfo.meta.source)
  const requested = quality ?? '128k'
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const allEligibleTiers = [requested, ...lower].filter(q => sourceList.some(s => supports(s, q)))
  if (!allEligibleTiers.length) throw new Error('No eligible audio quality')
  const LOSSLESS_TIERS = new Set(['wav', 'flac', 'flac24bit', 'dolby', 'master'])
  const STANDARD_FALLBACK_TIERS = new Set(['128k', '320k', 'flac', 'flac24bit', 'dolby', 'master'])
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
  const minBytes = minExpectedAudioBytes(musicInfo.interval)
  const trace = traceId && /^[a-zA-Z0-9_-]{1,64}$/.test(traceId) ? traceId : createTraceId()
  let lastError: unknown
  for (const tier of tiersToTry) {
    signal?.throwIfAborted()
    const eligible = sourceList.filter(s => supports(s, tier))
    const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
      const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
      return { ...result, ...await writeWinnerToCache(result.url, stream, {
        ...metadata, requestKey, id: musicInfo.id, trackKey: `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`,
        source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
        name: musicInfo.name, singer: musicInfo.singer, minBytes,
        version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
        quality: result.quality ?? tier, signal, throttle, onBuffering,
      }) }
    }
    const sources = eligible.map((source): SourceCandidate => ({
      id: source.scriptId,
      extensionId: source.extensionId,
      sourceId: source.sourceScriptId ?? source.sourceId,
      platform: musicInfo.meta.source,
      quality: tier,
    }))
    const candidates = selectSourceCandidates(sources, new Map(sources.map(c => [c.id, store.get(c)])), undefined, RACING_CANDIDATE_LIMIT)
    try {
      return await raceMusicUrls(
        candidates.map((candidate) => ({
          id: candidate.id,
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
          limit: RACING_CANDIDATE_LIMIT,
          minBytes,
          onAttempt: ({ candidateId, stage, firstByteMs }) => {
            const source = candidates.find(c => c.id === candidateId)!
            const at = Date.now()
            const event = { traceId: trace, at, extensionId: source.extensionId, sourceId: candidateId }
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
      ) as PreparedAudio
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
  onBuffering,
  throttle,
}: {
  musicInfo: AnyListen.Music.MusicInfo
  quality?: string
  type?: AnyListen.Music.FileType
  signal?: AbortSignal
  scope?: string
  traceId?: string
  onBuffering?: (bytes: number) => void
  throttle?: (bytes: number) => Promise<void>
}) => {
  if (musicInfo.isLocal || musicInfo.meta.source === 'webdav') throw new Error('Track requires host playback')
  const racing = getSettings()['player.sourceRacing']
  const allCandidates = racing ? await services.extensionSerive.getEnabledMusicUrlCandidates() : []
  const sourceList = allCandidates.filter(source => source.sourceId === musicInfo.meta.source)
  const requested = quality ?? '128k'
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const tier = [requested, ...lower].find(q => sourceList.some(s => supports(s, q)))
  const eligible = tier ? sourceList.filter(s => supports(s, tier)) : []
  const versions = eligible.map(s => JSON.stringify([s.scriptId, s.extensionVersion, tier])).sort()
  const requestKey = preparationKey(musicInfo, quality, versions)
  const cached = recoveredWinner(requestKey)
  if (cached) return cached
  const minBytes = minExpectedAudioBytes(musicInfo.interval)
  const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
    const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
    return { ...result, ...await writeWinnerToCache(result.url, stream, {
      ...metadata, requestKey, id: musicInfo.id, trackKey: `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`,
      source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
      name: musicInfo.name, singer: musicInfo.singer, minBytes,
      version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
      quality: result.quality ?? quality, signal, throttle, onBuffering,
    }) }
  }
  // Single-source prefetch uses the same media check and transfers the opened body to the writer.
  if (!racing) {
    return raceMusicUrls([{ id: 'legacy', run: () => handleGetMusicUrlLegacy({ musicInfo, quality, type }) }],
      { signal, minBytes, prepare }) as Promise<PreparedAudio>
  }
  const store = await getSourceScores()
  try {
    return await raceTrackPlatform({
      musicInfo, quality, type, signal, traceId, requestKey, allCandidates, store, onBuffering, throttle,
    })
  } catch (err) {
    signal?.throwIfAborted()
    try {
      return await findMusicAlternatives(musicInfo, (altTrack) => {
        signal?.throwIfAborted()
        return raceTrackPlatform({
          musicInfo: altTrack, quality, type, signal, traceId, requestKey, allCandidates, store, onBuffering, throttle,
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
