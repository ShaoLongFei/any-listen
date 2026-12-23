import { appState } from '@/app'

import { resolveDesktopTheme, type DesktopResolvedTheme } from './resolveDesktopTheme'

export { resolveDesktopTheme, type DesktopResolvedTheme }

export const getTheme = (skinId?: string | null): AnyListen.ThemeSetting => {
  return resolveDesktopTheme(skinId ?? appState.appSetting['theme.id']).theme
}
