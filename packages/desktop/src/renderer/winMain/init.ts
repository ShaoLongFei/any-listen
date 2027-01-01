import { winMainReadyEvent } from '@koda/app/common/event'
import { commandEvent } from '@koda/app/modules/command/event'
import { bindSharedServerPush } from '@koda/host-core/handlers'
import { DEFAULT_THEME_COLOR } from '@koda/theme/skins-meta.js'

import { actions } from '@/actions'
import { appEvent, updateSetting } from '@/app'
import { quit } from '@/app/actions'
import { desktopHostAdapter } from '@/hostAdapter'
import { registerDesktopHostBridge } from '@/hostBridge'
import { boxTools } from '@/modules/extension/clientTools'
import { refreshTheme } from '@/modules/theme'
import { initMainWindowHandler as initMainWindowHandlerTray } from '@/modules/tray'
import { exitApp } from '@/shared/electron'

import { isExistWindow as isExistLyricWindow } from '../winLyric/main'
import { rendererIPC as winLyricRendererIPC } from '../winLyric/rendererEvent'
import { winMainEvent } from './event'
import {
  clearCache as clearAppCache,
  closeWindow,
  createWindow,
  getCacheSize as getAppCacheSize,
  getWebContents,
  hideWindow,
  isExistWindow,
  isShowWindow,
  minimize,
  setFullScreen,
  setWindowBackgroundColor,
  setWindowBounds,
  showWindow,
  toggleHide,
} from './main'
import { init as initRendererEvent, rendererIPC } from './rendererEvent'
import { winMainState } from './state'
import { initTaskProgress } from './taskProgress'
import { initThumbarButtons } from './thumbarButtons'
import { getWindowSizeInfo } from './utils'

export const initWinMain = () => {
  registerDesktopHostBridge({
    getWebContents,
    getAppCacheSize,
    clearAppCache,
    updateSetting,
    getRendererIPC: () => rendererIPC,
    async relayLyricWindowSnapshot(snapshot) {
      if (!isExistLyricWindow()) return
      await winLyricRendererIPC.onLyricWindowSnapshot?.(snapshot)
    },
    boxTools,
  })
  initRendererEvent((name, data) => {
    getWebContents()?.send(name, data)
  })
  bindSharedServerPush(desktopHostAdapter)
  // Auto-update disabled: updates are managed externally.
  initMainWindowHandlerTray(winMainEvent, isExistWindow, isShowWindow)

  appEvent.on('updated_config', (keys, setting) => {
    if (keys.includes('theme.id')) {
      const nextTheme = refreshTheme(setting['theme.id'])
      setWindowBackgroundColor(nextTheme.colors['--color-primary-light-1000'] || DEFAULT_THEME_COLOR)
    }

    if (keys.includes('common.windowSizeId') && !winMainState.isFullScreen) {
      const windowSizeInfo = getWindowSizeInfo(setting['common.windowSizeId']!)
      setWindowBounds({ width: windowSizeInfo.width, height: windowSizeInfo.height })
    }
  })
  appEvent.on('inited', createWindow)
  appEvent.on('second_instance', (deeplink) => {
    if (isExistWindow()) {
      if (deeplink) void rendererIPC.deeplink(deeplink)
      else showWindow()
    } else if (import.meta.env.VITE_IS_MAC) createWindow()
    else actions.exec('app.quit')
  })
  appEvent.on('activate', () => {
    if (isExistWindow()) {
      showWindow()
    } else {
      createWindow()
    }
  })
  winMainEvent.on('inited', () => {
    winMainReadyEvent.emit()
  })
  winMainEvent.on('hide', () => {
    void rendererIPC.winShow(false)
  })
  winMainEvent.on('show', () => {
    void rendererIPC.winShow(true)
  })
  winMainEvent.on('fullscreen', (isFullscreen) => {
    void rendererIPC.fullscreen(isFullscreen)
  })

  commandEvent.register('viewMainCommand', async (command, ...args) => {
    return rendererIPC.executeCommand(command, args)
  })
  commandEvent.register('minimize', async () => {
    minimize()
  })
  commandEvent.register('fullscreenToggle', async (fullscreen?: boolean) => {
    setFullScreen(fullscreen ?? !winMainState.isFullScreen)
  })
  commandEvent.register('close', async (isForce) => {
    if (isForce) {
      exitApp(0)
      return
    }
    closeWindow()
  })
  commandEvent.register('exit', async () => {
    quit()
  })
  commandEvent.register('hide', async () => {
    hideWindow()
  })
  commandEvent.register('show', async () => {
    showWindow()
  })
  commandEvent.register('hideToggle', async () => {
    toggleHide()
  })

  initTaskProgress()
  initThumbarButtons()
}
