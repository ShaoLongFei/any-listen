import { onConnected, onRelease } from '@/modules/app/shared'
import { createUnsubscriptionSet } from '@/shared'

import { getCurrentVersionInfo, initCurrentVersionInfo } from './store/actions'

const init = async () => {
  const info = await getCurrentVersionInfo()
  initCurrentVersionInfo(info)
}

const unregistered = createUnsubscriptionSet()
export const initVersion = () => {
  onRelease(unregistered.clear.bind(unregistered))
  onConnected(() => {
    unregistered.register(() => {
      void init()
    })
  })
}
