import type { PreloadRemoteChannels } from '.'

export const createClientDiagnostics = (channels: PreloadRemoteChannels) =>
  ({
    getSourceDiagnostics: () => channels.remote.getSourceDiagnostics(),
  }) satisfies AnyListen.IPCDiagnostics.ServerActions
