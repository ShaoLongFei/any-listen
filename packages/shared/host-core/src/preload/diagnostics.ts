import type { PreloadRemoteChannels } from '.'

export const createClientDiagnostics = (channels: PreloadRemoteChannels) =>
  ({
    getSourceDiagnostics: () => channels.remote.getSourceDiagnostics(),
  }) satisfies Koda.IPCDiagnostics.ServerActions
