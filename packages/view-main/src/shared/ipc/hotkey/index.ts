import { desktopIpc, ipc, webIpc } from '../ipc'

export const getHotKey: Koda.IPC.CoreRpc['getHotKey'] = async () => {
  return ipc.getHotKey()
}

export const getHotkeyStatus: Koda.IPC.DesktopHostRpc['getHotkeyStatus'] = async () => {
  return import.meta.env.VITE_IS_WEB ? webIpc.getHotkeyStatus() : desktopIpc.getHotkeyStatus()
}
export const hotkeyConfigAction: Koda.IPC.CoreRpc['hotkeyConfigAction'] = async (action) => {
  return ipc.hotkeyConfigAction(action)
}
