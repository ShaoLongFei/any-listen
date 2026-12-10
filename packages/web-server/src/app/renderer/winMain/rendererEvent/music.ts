import { appState } from '@/app/app'
import { checkAllowPath } from '@/app/modules/fileSystem'
import { getLyricInfo, getMusicPic, getMusicUrl } from '@/app/modules/music'
import { preparationSession, sessionMusicUrl, sessionPreparation, setSessionPrefetch } from '@any-listen/app/modules/resources/prepareHost'
import { workers } from '@/app/worker'

import type { ExposeClientFunctions } from '.'

const session = (socket: Parameters<ExposeClientFunctions['getMusicUrl']>[0]) => preparationSession(socket, (release) => { socket.onClose(release) })

// 暴露给前端的方法
export const createExposeMusic = () => {
  return {
    async getMusicUrl(event, info) {
      return sessionMusicUrl(session(event), info, getMusicUrl)
    },
    async getMusicUrlCount(event) {
      return workers.dbService.musicUrlCount()
    },
    async clearMusicUrl(event) {
      return workers.dbService.musicUrlClear()
    },
    async setAudioPrefetch(event, owner, tracks) {
      setSessionPrefetch(session(event), owner, tracks)
    },
    async getAudioPreparation(event, musicInfo) {
      return sessionPreparation(session(event), musicInfo)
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
      return workers.dbService.rawLyricClear()
    },
    async createLocalMusicInfos(event, paths) {
      if (!import.meta.env.DEV) {
        // 客户端路径来自受控的文件浏览，这里再检查一次，避免直接传任意路径探测文件
        if (paths.some((p) => !checkAllowPath(p))) {
          throw new Error('One or more paths are not allowed')
        }
      }
      return workers.utilService.createLocalMusicInfos(paths, appState.machineId, true)
    },
  } satisfies Partial<ExposeClientFunctions>
}
