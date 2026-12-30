import {
  clearTrackSourcePreference as defaultClearTrackSourcePreference,
  getTrackSourcePreference as defaultGetTrackSourcePreference,
  listTrackSourceCandidates as defaultListTrackSourceCandidates,
  saveTrackSourcePreference as defaultSaveTrackSourcePreference,
} from '@any-listen/app/modules/resources/candidateSources'
import {
  clearPreparedAudio as defaultClearPreparedAudio,
  preparationSession as defaultPreparationSession,
  sessionMusicUrl as defaultSessionMusicUrl,
  sessionPreparation as defaultSessionPreparation,
  sessionPreparedUrl as defaultSessionPreparedUrl,
  setSessionPrefetch as defaultSetSessionPrefetch,
} from '@any-listen/app/modules/resources/prepareHost'

import type { HostAdapter } from '../adapter'
import type { SharedHostModules } from '../modules'

export interface MusicHandlerOptions {
  preparationSession?: typeof defaultPreparationSession
  sessionMusicUrl?: typeof defaultSessionMusicUrl
  setSessionPrefetch?: typeof defaultSetSessionPrefetch
  sessionPreparation?: typeof defaultSessionPreparation
  sessionPreparedUrl?: typeof defaultSessionPreparedUrl
  clearPreparedAudio?: typeof defaultClearPreparedAudio
  listTrackSourceCandidates?: typeof defaultListTrackSourceCandidates
  getTrackSourcePreference?: typeof defaultGetTrackSourcePreference
  saveTrackSourcePreference?: typeof defaultSaveTrackSourcePreference
  clearTrackSourcePreference?: typeof defaultClearTrackSourcePreference
}

export function createExposeMusic<TSession>(
  host: HostAdapter<TSession>,
  services: Pick<SharedHostModules, 'music'>,
  options: MusicHandlerOptions = {}
) {
  const preparationSessionFn = options.preparationSession ?? defaultPreparationSession
  const sessionMusicUrlFn = options.sessionMusicUrl ?? defaultSessionMusicUrl
  const setSessionPrefetchFn = options.setSessionPrefetch ?? defaultSetSessionPrefetch
  const sessionPreparationFn = options.sessionPreparation ?? defaultSessionPreparation
  const sessionPreparedUrlFn = options.sessionPreparedUrl ?? defaultSessionPreparedUrl
  const clearPreparedAudioFn = options.clearPreparedAudio ?? defaultClearPreparedAudio
  const listTrackSourceCandidatesFn = options.listTrackSourceCandidates ?? defaultListTrackSourceCandidates
  const getTrackSourcePreferenceFn = options.getTrackSourcePreference ?? defaultGetTrackSourcePreference
  const saveTrackSourcePreferenceFn = options.saveTrackSourcePreference ?? defaultSaveTrackSourcePreference
  const clearTrackSourcePreferenceFn = options.clearTrackSourcePreference ?? defaultClearTrackSourcePreference

  const getPrepSession = (session: TSession) =>
    preparationSessionFn(host.transport.getSessionKey(session), (release) => {
      host.transport.onSessionClose(session, release)
    })
  const lastPrepStatus = new Map<string, string>()

  return {
    async getMusicUrl(session: TSession, info: AnyListen.IPCMusic.GetMusicUrlInfo) {
      return sessionMusicUrlFn(getPrepSession(session), info, services.music.getMusicUrl, (stage) => {
        if (info.traceId) {
          void host.transport.sendCommandToSession(session, 'audioResolveStage', [info.traceId, stage]).catch(() => {})
        }
      })
    },
    async getMusicUrlCount(_session: TSession) {
      return host.workers.dbService.musicUrlCount()
    },
    async clearMusicUrl(_session: TSession) {
      await host.workers.dbService.musicUrlClear()
      clearPreparedAudioFn()
      host.transport.broadcastToAll('default', (client) => {
        void Promise.resolve(client.executeCommand('cacheUpdated', ['musicUrl'])).catch(() => {})
      })
    },
    async setAudioPrefetch(session: TSession, owner: string, tracks: AnyListen.Music.MusicInfo[]) {
      if (tracks.length) {
        host.logger.info('[player.next]', `prefetch(${owner}):`, tracks.map((t) => t.name).join(', '))
      }
      setSessionPrefetchFn(getPrepSession(session), owner, tracks)
    },
    async getAudioPreparation(session: TSession, musicInfo: AnyListen.Music.MusicInfo) {
      const status = await sessionPreparationFn(getPrepSession(session), musicInfo)
      if (lastPrepStatus.get(musicInfo.id) !== status) {
        if (lastPrepStatus.size > 50) lastPrepStatus.clear()
        lastPrepStatus.set(musicInfo.id, status)
        host.logger.info('[player.next]', `${musicInfo.name}:`, status)
      }
      return status
    },
    async getAudioPreparedUrl(session: TSession, musicInfo: AnyListen.Music.MusicInfo) {
      return sessionPreparedUrlFn(getPrepSession(session), musicInfo)
    },
    async listTrackSourceCandidates(_session: TSession, musicInfo: AnyListen.Music.MusicInfo) {
      return listTrackSourceCandidatesFn(musicInfo)
    },
    async getTrackSourcePreference(_session: TSession, musicInfo: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>) {
      return getTrackSourcePreferenceFn(musicInfo)
    },
    async saveTrackSourcePreference(_session: TSession, params: AnyListen.IPCMusic.SaveTrackSourcePreferenceParams) {
      return saveTrackSourcePreferenceFn(params)
    },
    async clearTrackSourcePreference(_session: TSession, musicInfo: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer'>) {
      return clearTrackSourcePreferenceFn(musicInfo)
    },
    async getMusicPic(_session: TSession, info: AnyListen.IPCMusic.GetMusicPicInfo) {
      return services.music.getMusicPic(info)
    },
    async getMusicLyric(_session: TSession, info: AnyListen.IPCMusic.GetMusicPicInfo) {
      return services.music.getLyricInfo(info)
    },
    async setMusicLyric(_session: TSession, id: string, info: AnyListen.Music.LyricInfo) {
      return host.workers.dbService.editedLyricSave(id, info)
    },
    async removeMusicLyric(_session: TSession, id: string) {
      return host.workers.dbService.editedLyricRemove([id])
    },
    async getMusicLyricCount(_session: TSession) {
      return host.workers.dbService.rawLyricCount()
    },
    async clearMusicLyric(_session: TSession) {
      await host.workers.dbService.rawLyricClear()
      host.transport.broadcastToAll('default', (client) => {
        void Promise.resolve(client.executeCommand('cacheUpdated', ['lyric'])).catch(() => {})
      })
    },
  }
}
