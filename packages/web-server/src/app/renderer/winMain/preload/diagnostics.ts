import type { IPCSocket } from '@/preload/ws'

export const createClientDiagnostics = (socket: IPCSocket) => ({
  getSourceDiagnostics: () => socket.remote.getSourceDiagnostics(),
}) satisfies AnyListen.IPCDiagnostics.ServerActions
