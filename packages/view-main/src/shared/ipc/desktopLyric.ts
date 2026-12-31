import { ipc } from './ipc'

export const showDesktopLyric: Koda.IPC.ServerIPC['showDesktopLyric'] = async () => {
  return ipc.showDesktopLyric()
}
export const hideDesktopLyric: Koda.IPC.ServerIPC['hideDesktopLyric'] = async () => {
  await ipc.hideDesktopLyric()
}
