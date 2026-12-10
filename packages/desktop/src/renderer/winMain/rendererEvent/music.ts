import { appState } from '@/app'
import { getLyricInfo, getMusicPic, getMusicUrl } from '@/modules/music'
import { preparationSession, sessionMusicUrl, sessionPreparation, setSessionPrefetch } from '@any-listen/app/modules/resources/prepareHost'
import { workers } from '@/worker'

import type { ExposeFunctions } from '.'

const session = (event: Electron.IpcMainEvent) => preparationSession(event.sender, (release) => {
  event.sender.once('destroyed', release)
})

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
      return workers.utilService.createLocalMusicInfos(paths, appState.machineId, true)
    },
  } satisfies Partial<ExposeFunctions>
}
