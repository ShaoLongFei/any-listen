import { themeState } from '@any-listen/app/modules/theme'

export interface ThemeHandlerOptions {
  getThemeSetting?: () => AnyListen.ThemeSetting
}

export function createExposeTheme<TSession>(options: ThemeHandlerOptions = {}) {
  const getThemeSettingFn = options.getThemeSetting ?? (() => themeState)

  return {
    async getThemeSetting(_session: TSession) {
      return getThemeSettingFn()
    },
  }
}
