import { QUALITYS } from '@any-listen/common/constants'
import { getFileType } from '@any-listen/common/tools'

import { getSettings } from '../../common'
import { raceMusicUrls } from './race'
import { services } from './shared'
import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { getSourceScores } from './sourceScoreStore'
import { recordSourceAttempt, selectSourceCandidates, type SourceCandidate } from './sourceScore'
import { findMusic } from './tools'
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
  return getMusicUrlByExtensionSource({
    extensionId: source.extensionId,
    source: source.id,
    musicInfo,
    quality,
    type,
  }).catch(async (e) => {
    console.error(e)
    excludeList.push(buildExtSourceId(source.extensionId, source.id))
    return handleGetMusicUrlLegacy({ musicInfo, quality, type }, excludeList)
  })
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
  const sourceList = racing
    ? (await services.extensionSerive.getEnabledMusicUrlCandidates()).filter(source => source.sourceId === musicInfo.meta.source)
    : []
  const requested = quality ?? '128k'
  const supports = (source: typeof sourceList[number], tier: string) => source.qualities == null || source.qualities.includes(tier)
  const lower = QUALITYS.slice(0, Math.max(0, QUALITYS.indexOf(requested as AnyListen.Music.Quality))).reverse()
  const tier = [requested, ...lower].find(q => sourceList.some(s => supports(s, q)))
  const eligible = tier ? sourceList.filter(s => supports(s, tier)) : []
  const versions = eligible.map(s => JSON.stringify([s.scriptId, s.extensionVersion, tier])).sort()
  const requestKey = preparationKey(musicInfo, quality, versions)
  const cached = recoveredWinner(requestKey)
  if (cached) return cached
  const prepare = async (result: AnyListen.IPCExtension.MusicUrlInfo, stream: ReadableStream<Uint8Array>, metadata: Record<string, unknown>) => {
    const versioned = result as typeof result & { contentVersion?: string; version?: string; versionId?: string }
    return { ...result, ...await writeWinnerToCache(result.url, stream, {
      ...metadata, requestKey, source: musicInfo.meta.source, musicId: musicInfo.meta.musicId || musicInfo.id,
      version: versioned.contentVersion ?? versioned.version ?? versioned.versionId,
      quality: result.quality ?? quality, signal, throttle, onBuffering,
    }) }
  }
  // Single-source prefetch uses the same media check and transfers the opened body to the writer.
  if (!racing) {
    return raceMusicUrls([{ id: 'legacy', run: () => handleGetMusicUrlLegacy({ musicInfo, quality, type }) }],
      { signal, prepare }) as Promise<PreparedAudio>
  }
  const store = await getSourceScores()
  if (!tier) throw new Error('No eligible audio quality')
  const sources = eligible.map((source): SourceCandidate => ({
    id: source.scriptId,
    extensionId: source.extensionId,
    sourceId: source.sourceScriptId ?? source.sourceId,
    platform: musicInfo.meta.source,
    quality: tier,
  }))
  const candidates = selectSourceCandidates(sources, new Map(sources.map(c => [c.id, store.get(c)])))
  const trace = traceId && /^[a-zA-Z0-9_-]{1,64}$/.test(traceId) ? traceId : createTraceId()
  return raceMusicUrls(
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
  ) as Promise<PreparedAudio>
}

export const getMusicUrl = async (data: {
  musicInfo: AnyListen.Music.MusicInfo
  quality?: string
  type?: AnyListen.Music.FileType
}): Promise<AnyListen.IPCExtension.MusicUrlInfo> => {
  // This is the original direct playback/refresh path after host preparation fails.
  return findMusic(data.musicInfo, musicInfo => handleGetMusicUrlLegacy({ musicInfo, quality: data.quality, type: data.type }))
}
