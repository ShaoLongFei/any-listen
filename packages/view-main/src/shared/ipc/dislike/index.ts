import { ipc } from '../ipc'

export const getInfo: Koda.IPC.ServerIPC['getDislikeInfo'] = async () => {
  return ipc.getDislikeInfo()
}

export const sendAction: Koda.IPC.ServerIPC['dislikeAction'] = async (action) => {
  return ipc.dislikeAction(action)
}
