import { ipc } from './ipc'

// TODO: check last start info
export const getLastStartInfo: Koda.IPC.ServerIPC['getLastStartInfo'] = async () => {
  return ipc.getLastStartInfo()
}
export const saveLastStartInfo: Koda.IPC.ServerIPC['saveLastStartInfo'] = async () => {
  await ipc.saveLastStartInfo()
}

export const getSearchHistoryList: Koda.IPC.ServerIPC['getSearchHistoryList'] = async () => {
  return ipc.getSearchHistoryList()
}
export const saveSearchHistoryList: Koda.IPC.ServerIPC['saveSearchHistoryList'] = async (list) => {
  return ipc.saveSearchHistoryList(list)
}
