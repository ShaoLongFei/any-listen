import { resolveSkinThemeSetting } from '@koda/theme/journal.js'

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
    backgroundColor: theme.colors['--color-primary-light-1000'] || '#faf6ed',
  }
}
