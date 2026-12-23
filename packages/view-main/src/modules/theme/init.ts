import { onConnected } from '@/modules/app/shared'

import { applySkinToDom, initSkinRuntime } from './skinController.svelte'

export const initTheme = () => {
  // Immediately hydrate backdrop image for the initial frame-0 DOM skin before IPC connects.
  applySkinToDom(document.documentElement.dataset.skin)
  onConnected(() => {
    void initSkinRuntime()
  })
}
