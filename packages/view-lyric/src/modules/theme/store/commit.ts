import { themeState } from './state'

export const updateTheme = (theme: Koda.ThemeSetting) => {
  themeState.theme = theme
}

export const setThemePreview = (preview: boolean) => {
  themeState.themePreview = preview
}
