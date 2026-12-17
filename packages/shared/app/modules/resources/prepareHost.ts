import { randomUUID } from 'node:crypto'

import { getFileType } from '@any-listen/common/tools'

import { getSettings } from '../../common'
import { prepareMusicUrl } from './musicUrl'
import { createAudioScheduler } from './prepare'
import { scheduleTrackAssetPrefetch } from './trackPrefetch'

import { createTraceId, sourceDiagnostics } from './sourceDiagnostics'
import { preparationKey } from './winnerCache'

const cacheable = (track: AnyListen.Music.MusicInfo): track is AnyListen.Music.MusicInfoOnline => !track.isLocal && track.meta.source !== 'webdav'
const scheduler = createAudioScheduler(async (request) => {
  const prepared = await prepareMusicUrl({ ...request, type: getFileType(request.quality) })
  // Once audio starts buffering or hits warm cache, prefetch cover + synced lyric + hot comments together.
  scheduleTrackAssetPrefetch(request.musicInfo)
  return prepared
},
  undefined, (_scope, track, quality) => track.isLocal ? track.id : preparationKey(track, quality),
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

export const setSessionPrefetch = (scope: string, owner: string, tracks: AnyListen.Music.MusicInfo[]) => {
  const settings = getSettings()
  scheduler.set(scope, owner, settings['player.audioPrefetch'] ? tracks.filter(cacheable) : [], settings['player.playQuality'])
}

export const sessionPreparation = (scope: string, track: AnyListen.Music.MusicInfo) => scheduler.status(scope, track, getSettings()['player.playQuality'])

export const sessionPreparedUrl = (scope: string, track: AnyListen.Music.MusicInfo) => scheduler.peek(scope, track, getSettings()['player.playQuality'])

export const clearPreparedAudio = () => scheduler.clear()

export const sessionMusicUrl = async (scope: string, info: AnyListen.IPCMusic.GetMusicUrlInfo, fallback: (info: AnyListen.IPCMusic.GetMusicUrlInfo) => Promise<AnyListen.IPCMusic.MusicUrlInfo>) => {
  const settings = getSettings()
  if (!info.isRefresh && cacheable(info.musicInfo) && (settings['player.audioPrefetch'] || settings['player.sourceRacing'])) {
    try {
      return await scheduler.play(scope, info.musicInfo, info.quality ?? settings['player.playQuality'], info.traceId, info.isRefresh)
    } catch {
      // Sources with unsupported stream formats still use the normal playback fallback.
    }
  }
  const result = await fallback(info)
  return info.traceId ? { ...result, traceId: info.traceId } : result
}
