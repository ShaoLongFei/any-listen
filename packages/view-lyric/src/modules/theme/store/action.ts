import { themeChangedEvent } from '@/shared/ipcMain/event'
import { ipc } from '@/shared/ipcMain/ipc'

import * as commit from './commit'

export const applyTheme = (_colors: AnyListen.ThemeSetting['colors']) => {
  // B1 "唱片月刊" tokens are fixed in index.html; ignore runtime theme overrides.
}

export const setThemePreview = (_preview: boolean) => {
  commit.setThemePreview(false)
}

export const themePreview = (_colors: AnyListen.ThemeSetting['colors'] | null) => {
  commit.setThemePreview(false)
}

export const registerRemoteThemeAction = () => {
  return themeChangedEvent.on((theme) => {
    commit.updateTheme(theme)
  })
}

export const getThemeSetting = async () => {
  return ipc.getThemeSetting()
}
