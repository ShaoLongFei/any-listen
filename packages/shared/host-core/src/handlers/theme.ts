import { themeState } from '@koda/app/modules/theme'

export interface ThemeHandlerOptions {
  getThemeSetting?: () => Koda.ThemeSetting
}

export function createExposeTheme<TSession>(options: ThemeHandlerOptions = {}) {
  const getThemeSettingFn = options.getThemeSetting ?? (() => themeState)

  return {
    async getThemeSetting(_session: TSession) {
      return getThemeSettingFn()
    },
  }
}
