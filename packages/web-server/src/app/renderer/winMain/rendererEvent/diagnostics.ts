import { sourceDiagnostics } from '@any-listen/app/modules/resources/sourceDiagnostics'

import type { ExposeClientFunctions } from '.'

export const createExposeDiagnostics = () => ({
  async getSourceDiagnostics(socket) {
    if (!global.anylisten.config.password || socket.winType !== 'main' || !socket.keyInfo?.clientId) throw new Error('Forbidden')
    return sourceDiagnostics.summary()
  },
}) satisfies Partial<ExposeClientFunctions>
