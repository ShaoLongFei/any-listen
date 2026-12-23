import { themeChangedEvent } from '@/shared/ipcMain/event'
import { ipc } from '@/shared/ipcMain/ipc'

import * as commit from './commit'

export const applyTheme = (theme?: Pick<AnyListen.ThemeSetting, 'id'> | null) => {
  if (typeof window !== 'undefined' && typeof window.applySkin === 'function') {
    window.applySkin(theme?.id)
  }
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
    applyTheme(theme)
  })
}

export const getThemeSetting = async () => {
  return ipc.getThemeSetting()
}
