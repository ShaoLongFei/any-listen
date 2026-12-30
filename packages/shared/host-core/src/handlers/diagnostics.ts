import { sourceDiagnostics } from '@any-listen/app/modules/resources/sourceDiagnostics'

import type { HostAdapter } from '../adapter'

export function createExposeDiagnostics<TSession>(host: HostAdapter<TSession>) {
  return {
    async getSourceDiagnostics(session: TSession): Promise<AnyListen.IPCDiagnostics.Snapshot> {
      host.transport.assertMainSession(session)
      return sourceDiagnostics.summary()
    },
  }
}
