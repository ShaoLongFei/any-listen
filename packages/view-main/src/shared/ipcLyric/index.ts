import { ipc } from './ipc'

export const sendPlayerEvent = async (event: Koda.IPCPlayer.PlayerEvent) => {
  return ipc.playerEvent(event)
}
