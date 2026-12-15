import { themeChangedEvent } from '@/shared/ipc/theme/event'

import * as commit from './commit'

export const applyTheme = (_colors: AnyListen.ThemeSetting['colors']) => {
  // B1 "唱片月刊" tokens are loaded canonically in index.html; never overwrite :root.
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

export { getThemeList, getThemeSetting } from '@/shared/ipc/theme'
