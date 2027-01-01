import { ipc } from './ipc'

export const sendPlayerEvent = async (event: Koda.IPCPlayer.PlayerEvent) => {
  return ipc.playerEvent(event)
}

export const sendLyricWindowSnapshotDirect = async (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => {
  return ipc.onLyricWindowSnapshot?.(snapshot)
}
