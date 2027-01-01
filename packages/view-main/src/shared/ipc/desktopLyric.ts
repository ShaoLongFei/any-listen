import { webIpc } from './ipc'

export const showDesktopLyric: Koda.IPCDesktopLyric.ServerActions['showDesktopLyric'] = async () => {
  return webIpc.showDesktopLyric()
}
export const hideDesktopLyric: Koda.IPCDesktopLyric.ServerActions['hideDesktopLyric'] = async () => {
  await webIpc.hideDesktopLyric()
}
