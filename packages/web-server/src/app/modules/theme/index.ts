import { themeEvent, themeState } from '@any-listen/app/modules/theme'

import { getAllThemes, getTheme, removeTheme as removeThemeData, saveTheme as saveThemeData } from './data'

export const initTheme = async () => {
  // B1 "唱片月刊" is fixed; ignore legacy theme.id/lightId/darkId changes and
  // OS light/dark changes so connected clients never receive non-B1 themes.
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
