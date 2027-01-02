import { randomUUID } from 'node:crypto'

import { QUALITYS } from '@koda/common/constants'
import { getFileType } from '@koda/common/tools'

const KNOWN_QUALITIES: ReadonlySet<string> = new Set<string>(QUALITYS)
const normalizeMusicQuality = (raw: string | undefined, fallback: Koda.Music.Quality): Koda.Music.Quality =>
  raw && KNOWN_QUALITIES.has(raw) ? (raw as Koda.Music.Quality) : fallback

import { getSettings } from '../../common'
import { resolveDownloadedPlaybackUrl, tryGetDownloadManager } from '../download/playbackAsset'
import { prepareMusicUrl, type AudioResolveStage } from './musicUrl'
import { createAudioScheduler } from './prepare'
import { scheduleTrackAssetPrefetch } from './trackPrefetch'

import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { preparationKey } from './winnerCache'

const scheduler = createAudioScheduler(async (request) => {
  const prepared = await prepareMusicUrl({ ...request, type: getFileType(request.quality) })
  // Once audio starts buffering or hits warm cache, prefetch cover + synced lyric + hot comments together.
  scheduleTrackAssetPrefetch(request.musicInfo)
  return prepared
},
  undefined, (_scope, track, quality) => preparationKey(track, quality),
  (cache, predicted, traceId) => sourceDiagnostics.record({ traceId: traceId ?? createTraceId(), at: Date.now(), stage: 'cache', cache, predicted, ok: cache !== 'cold' }),
  15_000)
const sessions = new WeakMap<object, string>()

/** Bind all owners to the authenticated connection object, including separate tabs of the same client. */
export const preparationSession = (connection: object, onClose: (release: () => void) => void) => {
  let scope = sessions.get(connection)
  if (!scope) {
    scope = randomUUID()
    sessions.set(connection, scope)
    const id = scope
    onClose(() => {
      sessions.delete(connection)
      scheduler.release(id)
    })
  }
  return scope
}

export const setSessionPrefetch = (scope: string, owner: string, tracks: Koda.Music.MusicInfo[]) => {
  const settings = getSettings()
  scheduler.set(scope, owner, settings['player.audioPrefetch'] ? tracks : [], settings['player.playQuality'])
}

export const sessionPreparation = (scope: string, track: Koda.Music.MusicInfo) => scheduler.status(scope, track, getSettings()['player.playQuality'])

export const sessionPreparedUrl = (scope: string, track: Koda.Music.MusicInfo) => scheduler.peek(scope, track, getSettings()['player.playQuality'])

export const clearPreparedAudio = () => scheduler.clear()

let activeForegroundResolutions = 0
const beginForegroundPlayback = () => {
  const manager = tryGetDownloadManager()
  if (!manager) return () => {}
  if (activeForegroundResolutions === 0) manager.notifyForegroundPlaybackActive(true)
  activeForegroundResolutions++
  let released = false
  return () => {
    if (released) return
    released = true
    activeForegroundResolutions = Math.max(0, activeForegroundResolutions - 1)
    if (activeForegroundResolutions === 0) {
      tryGetDownloadManager()?.notifyForegroundPlaybackActive(false)
    }
  }
}

export const sessionMusicUrl = async (
  scope: string,
  info: Koda.IPCMusic.GetMusicUrlInfo,
  fallback: (info: Koda.IPCMusic.GetMusicUrlInfo) => Promise<Koda.IPCMusic.MusicUrlInfo>,
  onStage?: (stage: AudioResolveStage) => void
): Promise<Koda.IPCMusic.MusicUrlInfo> => {
  const startedAt = Date.now()
  const traceId = info.traceId ?? createTraceId()
  const settings = getSettings()
  const requestedQuality: Koda.Music.Quality = info.quality ?? settings['player.playQuality']
  const recordPlaybackOutcome = (ok: boolean) => {
    sourceDiagnostics.record({
      traceId,
      at: Date.now(),
      stage: 'playback',
      ok,
      durationMs: Math.max(0, Date.now() - startedAt),
    })
  }
  const unpinTask = !info.isRefresh ? scheduler.pin(scope, info.musicInfo, requestedQuality) : () => {}
  try {
    if (!info.isRefresh) {
      const downloaded = await resolveDownloadedPlaybackUrl(info.musicInfo)
      if (downloaded) {
        recordPlaybackOutcome(true)
        return {
          url: downloaded.url,
          quality: normalizeMusicQuality(downloaded.quality, requestedQuality),
          isFromCache: true,
          ...(info.traceId ? { traceId: info.traceId } : {}),
        }
      }
    }
    const endForegroundPlayback = beginForegroundPlayback()
    try {
      if (settings['player.sourceRacing']) {
        // Source racing handles primary + parallel cross-platform alternatives within a 10s budget.
        // Never fall back to the legacy 10s-per-source serial chain when source racing is enabled.
        const res = await scheduler.play(
          scope,
          info.musicInfo,
          requestedQuality,
          info.traceId,
          info.isRefresh,
          onStage
        )
        recordPlaybackOutcome(true)
        return {
          ...res,
          quality: normalizeMusicQuality(res.quality, requestedQuality),
        }
      }
      if (!info.isRefresh && settings['player.audioPrefetch']) {
        try {
          const res = await scheduler.play(
            scope,
            info.musicInfo,
            requestedQuality,
            info.traceId,
            info.isRefresh,
            onStage
          )
          recordPlaybackOutcome(true)
          return {
            ...res,
            quality: normalizeMusicQuality(res.quality, requestedQuality),
          }
        } catch {
          // Non-racing prefetch mode keeps legacy fallback for unsupported stream formats.
        }
      }
      const result = await fallback(info)
      recordPlaybackOutcome(true)
      return info.traceId ? { ...result, traceId: info.traceId } : result
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError'
      if (!isAbort) recordPlaybackOutcome(false)
      throw err
    } finally {
      endForegroundPlayback()
    }
  } finally {
    unpinTask()
  }
}
