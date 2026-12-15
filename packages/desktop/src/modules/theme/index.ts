import { themeEvent, themeState } from '@any-listen/app/modules/theme'

import { getAllThemes, getTheme, removeTheme as removeThemeData, saveTheme as saveThemeData } from './data'

export const initTheme = async () => {
  // B1 "唱片月刊" is fixed; do not re-theme main or lyric windows on config
  // updates or OS appearance changes (tray still listens to system_theme_change).
  Object.assign(themeState, getTheme())
}

export const getThemeSetting = () => {
  return themeState
}

export const getThemeList = () => {
  return getAllThemes()
}

export const saveTheme = (theme: AnyListen.Theme) => {
  saveThemeData(theme)
  themeEvent.theme_list_change(getAllThemes())
}

export const removeTheme = (id: string) => {
  removeThemeData(id)
  themeEvent.theme_list_change(getAllThemes())
}

export { themeEvent, themeState }
