import { resolveSkinThemeSetting } from '@koda/theme/journal.js'
import { DEFAULT_THEME_COLOR } from '@koda/theme/skins-meta.js'

export interface DesktopResolvedTheme {
  theme: Koda.ThemeSetting
  nativeThemeSource: 'light' | 'dark'
  backgroundColor: string
}

export const resolveDesktopTheme = (skinId?: string | null): DesktopResolvedTheme => {
  const theme = resolveSkinThemeSetting(skinId)
  return {
    theme,
    nativeThemeSource: theme.isDark ? 'dark' : 'light',
    backgroundColor: theme.colors['--color-primary-light-1000'] || DEFAULT_THEME_COLOR,
  }
}
