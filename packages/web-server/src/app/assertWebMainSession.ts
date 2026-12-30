import type { ServerSocketWinMain } from '@/modules/ipc/websocket'

export function assertWebMainSession(socket: ServerSocketWinMain): void {
  if (socket.winType !== 'main' || !socket.keyInfo?.clientId) {
    throw new Error('Forbidden')
  }
}
