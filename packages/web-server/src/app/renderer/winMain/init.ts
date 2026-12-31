import { winMainReadyEvent } from '@koda/app/common/event'
import { bindSharedServerPush } from '@koda/host-core/handlers'

import { appEvent } from '@/app/app'
import { webHostAdapter } from '@/app/hostAdapter'

import { init as initRendererEvent } from './rendererEvent'

export const initWinMain = () => {
  initRendererEvent()
  bindSharedServerPush(webHostAdapter)
  // Auto-update disabled: updates are managed externally.

  appEvent.on('inited', () => {
    winMainReadyEvent.emit()
  })
}
