import { sourceDiagnostics } from '@any-listen/app/modules/resources/sourceDiagnostics'

import { getWebContents } from '../main'
import type { ExposeFunctions } from '.'

export const createExposeDiagnostics = () => ({
  async getSourceDiagnostics(event) {
    if (!event.sender || event.sender !== getWebContents() || event.senderFrame !== event.sender.mainFrame) throw new Error('Forbidden')
    return sourceDiagnostics.summary()
  },
}) satisfies Partial<ExposeFunctions>
