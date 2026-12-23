import { themeState } from '@any-listen/app/modules/theme'
import { nativeTheme } from 'electron'

import { appState } from '@/app'

import { resolveDesktopTheme } from './data'

export const refreshTheme = (skinId?: string | null): AnyListen.ThemeSetting => {
  const resolved = resolveDesktopTheme(skinId ?? appState.appSetting['theme.id'])
  Object.assign(themeState, resolved.theme)
  nativeTheme.themeSource = resolved.nativeThemeSource
  return themeState
}

export const initTheme = async () => {
  refreshTheme()
}

export const getThemeSetting = () => {
  return themeState
}

export { themeState }
