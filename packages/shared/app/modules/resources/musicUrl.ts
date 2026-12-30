import { QUALITYS } from '@any-listen/common/constants'
import { getFileType } from '@any-listen/common/tools'

import { getSettings } from '../../common'
import { parseUpstreamMusicUrlResponse } from '../../utils/boundarySchemas'
import { getTrackSourcePreferenceSync } from './candidateSources'
import { minExpectedAudioBytes, parseIntervalSeconds, raceMusicUrls } from './race'
import { services } from './shared'
import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { getSourceScores } from './sourceScoreStore'
import { recordSourceAttempt, selectSourceCandidates, type SourceCandidate } from './sourceScore'
import { findMusic, findMusicAlternativesParallel } from './tools'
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
      const validated = parseUpstreamMusicUrlResponse(result, {
        allowFileProtocol: Boolean(import.meta.env.VITE_IS_DESKTOP),
        allowRelativePath: true,
        fallbackQuality: quality || '128k',
      })
      if (!validated.ok) throw new Error(`Get music url failed: ${validated.error}`)
      if (!allowedUrl(validated.value.url)) throw new Error('Get music url failed, url not allowed')
      return {
        ...result,
        url: validated.value.url,
        quality: validated.value.quality,
      }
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

export type AudioResolveStage = 'primary' | 'alternatives' | 'buffering'

const URGENT_PRIMARY_LIMIT = 3
const URGENT_HEDGE_LIMIT = 2
const URGENT_HEDGE_DELAY_MS = 1500
const URGENT_ALTERNATIVE_DELAY_MS = 5_000
const URGENT_TOTAL_TIMEOUT_MS = 10_000
const BACKGROUND_TOTAL_TIMEOUT_MS = 20_000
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
  timeoutMs,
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
  timeoutMs?: () => number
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
      const cached = await writeWinnerToCache(result.url, stream, {
        ...metadata, requestKey, id: musicInfo.id, trackKey: `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`,
        source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
        name: musicInfo.name, singer: musicInfo.singer, minBytes, expectedSeconds,
        version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
        quality: result.quality ?? wonTier, signal, throttle, onBuffering,
      })
      return { ...result, ...cached, quality: cached.quality ?? result.quality ?? wonTier }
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
        timeoutMs: timeoutMs ? timeoutMs() : URGENT_TOTAL_TIMEOUT_MS,
        minBytes,
        expectedSeconds,
        trackName: musicInfo.name,
        platform: musicInfo.meta.source,
        onAttempt: ({ candidateId, stage, firstByteMs, previewIntercepted }) => {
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
            sourceDiagnostics.record({
              ...event,
              stage: stage === 'success' ? 'audio' : stage === 'interrupted' ? 'interrupted' : stage === 'canceled' ? 'loser' : 'error',
              ok: stage === 'success',
              ...(previewIntercepted ? { previewIntercepted: true } : {}),
            })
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
  refresh = false,
  bypassPreference = false,
  hedgeDelayMs,
  alternativeDelayMs,
  totalTimeoutMs,
  onStage,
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
  refresh?: boolean
  bypassPreference?: boolean
  hedgeDelayMs?: number
  alternativeDelayMs?: number
  totalTimeoutMs?: number
  onStage?: (stage: AudioResolveStage) => void
  onBuffering?: (bytes: number) => void
  throttle?: (bytes: number) => Promise<void>
}) => {
  // Prioritize locally remembered per-track source preference when available.
  let effectiveMusicInfo = musicInfo
  let fallbackOriginalTrack: AnyListen.Music.MusicInfoOnline | null = null
  if (!bypassPreference) {
    const savedPref = getTrackSourcePreferenceSync(musicInfo)
    if (savedPref?.musicInfo) {
      const currentId = musicInfo.meta.musicId || musicInfo.id
      const differsFromCurrent =
        savedPref.platform !== musicInfo.meta.source || savedPref.musicId !== currentId
      if (differsFromCurrent) {
        effectiveMusicInfo = savedPref.musicInfo
        fallbackOriginalTrack = musicInfo
      }
    }
  }

  const racing = getSettings()['player.sourceRacing']
  const allCandidates = racing ? await services.extensionSerive.getEnabledMusicUrlCandidates() : []
  const sourceList = allCandidates.filter(source => source.sourceId === effectiveMusicInfo.meta.source)
  const requested = quality ?? '128k'
  const trackKey = `${effectiveMusicInfo.meta.source}:${effectiveMusicInfo.meta.musicId || effectiveMusicInfo.id}`
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const tier = [requested, ...lower].find(q => sourceList.some(s => supports(s, q)))
  const eligible = tier ? sourceList.filter(s => supports(s, tier)) : []
  const versions = eligible.map(s => JSON.stringify([s.scriptId, s.extensionVersion, tier])).sort()
  const requestKey = preparationKey(effectiveMusicInfo, quality, versions)
  const expectedSeconds = parseIntervalSeconds(effectiveMusicInfo.interval || musicInfo.interval)
  const minBytes = minExpectedAudioBytes(effectiveMusicInfo.interval || musicInfo.interval, { platform: effectiveMusicInfo.meta.source })
  // Use the conservative base floor when validating existing cache entries (may come from cross-platform fallback).
  const cacheMinBytes = minExpectedAudioBytes(effectiveMusicInfo.interval || musicInfo.interval)
  if (!refresh) {
    const cached = recoveredWinner(requestKey, cacheMinBytes) ?? recoveredHigherTrackWinner(trackKey, requested, cacheMinBytes)
    if (cached) return cached
  }
  const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
    const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
    const cached = await writeWinnerToCache(result.url, stream, {
      ...metadata, requestKey, id: effectiveMusicInfo.id, trackKey,
      source: effectiveMusicInfo.meta.source, musicId: effectiveMusicInfo.meta.musicId || effectiveMusicInfo.id,
      name: effectiveMusicInfo.name, singer: effectiveMusicInfo.singer, minBytes, expectedSeconds,
      version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
      quality: result.quality ?? quality, signal, throttle, onBuffering,
    })
    return { ...result, ...cached, quality: cached.quality ?? result.quality ?? requested }
  }
  // Single-source prefetch uses the same media check and transfers the opened body to the writer.
  if (!racing) {
    onStage?.('primary')
    return raceMusicUrls([{ id: 'legacy', run: () => handleGetMusicUrlLegacy({ musicInfo: effectiveMusicInfo, quality, type }) }],
      { signal, timeoutMs: totalTimeoutMs ?? (urgent ? URGENT_TOTAL_TIMEOUT_MS : BACKGROUND_TOTAL_TIMEOUT_MS), minBytes, expectedSeconds, trackName: effectiveMusicInfo.name, platform: effectiveMusicInfo.meta.source, prepare }) as Promise<PreparedAudio>
  }

  const store = await getSourceScores()
  const budgetMs = totalTimeoutMs ?? (urgent ? URGENT_TOTAL_TIMEOUT_MS : BACKGROUND_TOTAL_TIMEOUT_MS)
  const altDelay = alternativeDelayMs ?? URGENT_ALTERNATIVE_DELAY_MS
  const deadlineAt = Date.now() + budgetMs
  const remainingMs = () => Math.max(50, deadlineAt - Date.now())

  return new Promise<PreparedAudio>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return
    }

    let settled = false
    let primaryDone = false
    let altStarted = false
    let altSearchDone = false
    let activeBranches = 0
    let primaryError: unknown
    let lastError: unknown
    let altTimer: ReturnType<typeof setTimeout> | undefined
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined

    const branchControllers = new Set<AbortController>()
    const altSearchController = new AbortController()

    const clearTimers = () => {
      if (altTimer) { clearTimeout(altTimer); altTimer = undefined }
      if (deadlineTimer) { clearTimeout(deadlineTimer); deadlineTimer = undefined }
    }

    const abortAll = (reason?: unknown) => {
      if (!altSearchController.signal.aborted) altSearchController.abort(reason)
      for (const ctrl of branchControllers) {
        if (!ctrl.signal.aborted) ctrl.abort(reason)
      }
      branchControllers.clear()
    }

    const onOuterAbort = () => {
      const reason = signal?.reason ?? new DOMException('Aborted', 'AbortError')
      clearTimers()
      abortAll(reason)
      if (!settled) {
        settled = true
        reject(reason)
      }
    }

    const detachOuter = () => {
      signal?.removeEventListener('abort', onOuterAbort)
    }

    signal?.addEventListener('abort', onOuterAbort, { once: true })

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      clearTimers()
      abortAll(err)
      detachOuter()
      reject(err)
    }

    const maybeFailAllExhausted = () => {
      if (!settled && primaryDone && altStarted && altSearchDone && activeBranches === 0) {
        fail(primaryError ?? lastError ?? new Error('No eligible audio source'))
      }
    }

    const spawnBranch = (targetTrack: AnyListen.Music.MusicInfoOnline, isPrimary: boolean) => {
      if (settled || signal?.aborted) return
      const ctrl = new AbortController()
      branchControllers.add(ctrl)
      activeBranches++
      void raceTrackPlatform({
        musicInfo: targetTrack,
        quality,
        type,
        signal: ctrl.signal,
        traceId,
        requestKey,
        allCandidates,
        store,
        urgent,
        hedgeDelayMs,
        timeoutMs: remainingMs,
        expectedInterval: musicInfo.interval,
        onBuffering,
        throttle,
      }).then(
        (media) => {
          if (settled) {
            if (!ctrl.signal.aborted) ctrl.abort()
            branchControllers.delete(ctrl)
            return
          }
          settled = true
          clearTimers()
          if (!altSearchController.signal.aborted) altSearchController.abort()
          for (const other of [...branchControllers]) {
            if (other !== ctrl) {
              if (!other.signal.aborted) other.abort()
              branchControllers.delete(other)
            }
          }
          if (media.completed) {
            void media.completed.finally(() => {
              branchControllers.delete(ctrl)
              detachOuter()
            }).catch(() => {})
          } else {
            branchControllers.delete(ctrl)
            detachOuter()
          }
          resolve(media)
        },
        (err) => {
          branchControllers.delete(ctrl)
          activeBranches--
          if (isPrimary) {
            primaryDone = true
            primaryError = err
            if (!settled && !altStarted) launchAlternatives()
          } else {
            lastError = err
          }
          maybeFailAllExhausted()
        }
      )
    }

    const launchAlternatives = () => {
      if (settled || altStarted || signal?.aborted) return
      altStarted = true
      if (altTimer) { clearTimeout(altTimer); altTimer = undefined }
      onStage?.('alternatives')
      if (fallbackOriginalTrack) {
        spawnBranch(fallbackOriginalTrack, false)
      }
      void findMusicAlternativesParallel(
        effectiveMusicInfo,
        (altTrack) => {
          if (!settled && !altSearchController.signal.aborted) {
            if (
              fallbackOriginalTrack &&
              altTrack.meta.source === fallbackOriginalTrack.meta.source &&
              (altTrack.meta.musicId || altTrack.id) === (fallbackOriginalTrack.meta.musicId || fallbackOriginalTrack.id)
            ) {
              return
            }
            spawnBranch(altTrack, false)
          }
        },
        { signal: altSearchController.signal }
      ).finally(() => {
        altSearchDone = true
        maybeFailAllExhausted()
      })
    }

    onStage?.('primary')
    spawnBranch(effectiveMusicInfo, true)

    altTimer = setTimeout(() => {
      launchAlternatives()
    }, altDelay)

    deadlineTimer = setTimeout(() => {
      fail(new Error('Audio resolution timeout'))
    }, budgetMs)
  })
}

export const getMusicUrl = async (data: {
  musicInfo: AnyListen.Music.MusicInfo
  quality?: string
  type?: AnyListen.Music.FileType
}): Promise<AnyListen.IPCExtension.MusicUrlInfo> => {
  // This is the original direct playback/refresh path after host preparation fails.
  return findMusic(data.musicInfo, musicInfo => handleGetMusicUrlLegacy({ musicInfo, quality: data.quality, type: data.type }))
}
