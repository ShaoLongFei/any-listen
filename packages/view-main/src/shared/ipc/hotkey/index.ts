import { ipc } from '../ipc'

export const getHotKey: Koda.IPC.ServerIPC['getHotKey'] = async () => {
  return ipc.getHotKey()
}

export const getHotkeyStatus: Koda.IPC.ServerIPC['getHotkeyStatus'] = async () => {
  return ipc.getHotkeyStatus()
}
export const hotkeyConfigAction: Koda.IPC.ServerIPC['hotkeyConfigAction'] = async (action) => {
  return ipc.hotkeyConfigAction(action)
}
