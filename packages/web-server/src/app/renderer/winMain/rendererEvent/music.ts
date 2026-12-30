import { logs } from '@any-listen/app/modules/logs'
import { getLyricInfo, getMusicPic, getMusicUrl } from '@/app/modules/music'
import { clearPreparedAudio, preparationSession, sessionMusicUrl, sessionPreparation, sessionPreparedUrl, setSessionPrefetch } from '@any-listen/app/modules/resources/prepareHost'
import { workers } from '@/app/worker'
import { broadcastAll } from '@/modules/ipc/websocket'

import type { ExposeClientFunctions } from '.'

const session = (socket: Parameters<ExposeClientFunctions['getMusicUrl']>[0]) => preparationSession(socket, (release) => { socket.onClose(release) })
const lastPrepStatus = new Map<string, string>()

// 暴露给前端的方法
export const createExposeMusic = () => {
  return {
    async getMusicUrl(event, info) {
      return sessionMusicUrl(session(event), info, getMusicUrl, (stage) => {
        if (info.traceId) {
          void event.remote.executeCommand('audioResolveStage', [info.traceId, stage]).catch(() => {})
        }
      })
    },
    async getMusicUrlCount(event) {
      return workers.dbService.musicUrlCount()
    },
    async clearMusicUrl(event) {
      await workers.dbService.musicUrlClear()
      clearPreparedAudio()
      broadcastAll((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remote.executeCommand('cacheUpdated', ['musicUrl']).catch(() => {})
      })
    },
    async setAudioPrefetch(event, owner, tracks) {
      if (tracks.length) {
        logs.App.logcat.info('[player.next]', `prefetch(${owner}):`, tracks.map((t) => t.name).join(', '))
      }
      setSessionPrefetch(session(event), owner, tracks)
    },
    async getAudioPreparation(event, musicInfo) {
      const status = await sessionPreparation(session(event), musicInfo)
      if (lastPrepStatus.get(musicInfo.id) !== status) {
        if (lastPrepStatus.size > 50) lastPrepStatus.clear()
        lastPrepStatus.set(musicInfo.id, status)
        logs.App.logcat.info('[player.next]', `${musicInfo.name}:`, status)
      }
      return status
    },
    async getAudioPreparedUrl(event, musicInfo) {
      return sessionPreparedUrl(session(event), musicInfo)
    },

    async getMusicPic(event, info) {
      return getMusicPic(info)
    },

    async getMusicLyric(event, info) {
      return getLyricInfo(info)
    },
    async setMusicLyric(event, id, info) {
      return workers.dbService.editedLyricSave(id, info)
    },
    async removeMusicLyric(event, id) {
      return workers.dbService.editedLyricRemove([id])
    },
    async getMusicLyricCount(event) {
      return workers.dbService.rawLyricCount()
    },
    async clearMusicLyric(event) {
      await workers.dbService.rawLyricClear()
      broadcastAll((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        void socket.remote.executeCommand('cacheUpdated', ['lyric']).catch(() => {})
      })
    },
  } satisfies Partial<ExposeClientFunctions>
}
