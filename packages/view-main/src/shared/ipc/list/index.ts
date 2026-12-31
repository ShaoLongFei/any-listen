import { ipc } from '../ipc'

export const getAllList: Koda.IPC.ServerIPC['getAllUserLists'] = async () => {
  return ipc.getAllUserLists()
}
export const getListMusics: Koda.IPC.ServerIPC['getListMusics'] = async (id) => {
  return ipc.getListMusics(id)
}
export const checkListExistMusic: Koda.IPC.ServerIPC['checkListExistMusic'] = async (id, musicId) => {
  return ipc.checkListExistMusic(id, musicId)
}
export const getListCover: Koda.IPC.ServerIPC['getListCover'] = async (listId) => {
  return ipc.getListCover(listId)
}
export const getMusicExistListIds: Koda.IPC.ServerIPC['getMusicExistListIds'] = async (id) => {
  return ipc.getMusicExistListIds(id)
}

export const sendListAction: Koda.IPC.ServerIPC['listAction'] = async (action) => {
  return ipc.listAction(action)
}

let lastId: string | null = null
export const getListPrevSelectId: Koda.IPC.ServerIPC['getListPrevSelectId'] = async () => {
  lastId = await ipc.getListPrevSelectId()
  return lastId
}
export const saveListPrevSelectId: Koda.IPC.ServerIPC['saveListPrevSelectId'] = async (id) => {
  if (lastId === id) return
  lastId = id
  await ipc.saveListPrevSelectId(id)
}
export const getListScrollPosition: Koda.IPC.ServerIPC['getListScrollPosition'] = async () => {
  return ipc.getListScrollPosition()
}
export const saveListScrollPosition: Koda.IPC.ServerIPC['saveListScrollPosition'] = async (id, position) => {
  return ipc.saveListScrollPosition(id, position)
}

export const syncUserList: Koda.IPC.ServerIPC['syncUserList'] = async (id) => {
  return ipc.syncUserList(id)
}
