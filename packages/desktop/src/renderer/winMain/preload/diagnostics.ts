import type { MainCall } from '.'

export const createClientDiagnostics = (main: MainCall) => ({
  getSourceDiagnostics: () => main.getSourceDiagnostics(),
}) satisfies AnyListen.IPCDiagnostics.ServerActions
