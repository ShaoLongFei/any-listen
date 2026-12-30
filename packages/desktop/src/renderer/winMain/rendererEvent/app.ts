import { quit } from '@/app/actions'
import { clipboardReadText, clipboardWriteText, exitApp, openDirInExplorer, openUrl } from '@/shared/electron'
import { getFonts } from '@/shared/fontManage'

import type { ExposeFunctions } from '.'
import {
  closeWindow,
  minimize,
  setFullScreen,
  showOpenDialog,
  showSaveDialog,
  toggleDevTools,
} from '../main'

// 仅 Desktop 端暴露给前端的方法
export const createExposeApp = () => {
  return {
    async minWindow() {
      minimize()
    },
    async closeWindow(_event, isForce) {
      if (isForce) {
        exitApp(0)
        return
      }
      closeWindow()
    },
    async exitApp() {
      quit()
    },
    async fullscreenWindow(_event, isFull) {
      setFullScreen(isFull)
    },
    async showOpenDialog(_event, opts) {
      return showOpenDialog(opts)
    },
    async showSaveDialog(_event, opts) {
      return showSaveDialog(opts)
    },
    async openDirInExplorer(_event, path) {
      openDirInExplorer(path)
    },
    async clipboardReadText() {
      return clipboardReadText()
    },
    async clipboardWriteText(_event, text) {
      clipboardWriteText(text)
    },
    async openDevTools() {
      toggleDevTools()
    },
    async openUrl(_event, url) {
      return openUrl(url)
    },
    async getSystemFonts() {
      return getFonts()
    },
  } satisfies Partial<ExposeFunctions>
}
