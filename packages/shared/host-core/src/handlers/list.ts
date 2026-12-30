import {
  checkListExistMusic,
  getAllUserLists,
  getListMusics,
  getListScrollInfo,
  getMusicExistListIds,
  saveListScrollPosition,
  sendMusicListAction,
  syncUserList,
} from '@any-listen/app/modules/musicList'

import type { SharedHostModules } from '../modules'

export function createExposeList<TSession>(services: Pick<SharedHostModules, 'musicList'>) {
  return {
    async getAllUserLists(_session: TSession) {
      return getAllUserLists()
    },
    async getListMusics(_session: TSession, listId: string) {
      return getListMusics(listId)
    },
    async getListCover(_session: TSession, listId: string) {
      return (await services.musicList.getListsCover([listId]))[listId]
    },
    async getMusicExistListIds(_session: TSession, musicId: string) {
      return getMusicExistListIds(musicId)
    },
    async checkListExistMusic(_session: TSession, listId: string, musicId: string) {
      return checkListExistMusic(listId, musicId)
    },
    async listAction(_session: TSession, action: AnyListen.IPCList.ActionList) {
      return sendMusicListAction(action)
    },
    async getListScrollPosition(_session: TSession) {
      return getListScrollInfo()
    },
    async saveListScrollPosition(_session: TSession, id: string, position: number) {
      return saveListScrollPosition(id, position)
    },
    async syncUserList(_session: TSession, id: string) {
      return syncUserList(id)
    },
  }
}
