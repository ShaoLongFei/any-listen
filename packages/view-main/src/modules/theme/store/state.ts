export interface InitState {
  theme: Koda.ThemeSetting
  themePreview: boolean
}

const empty = {}
export const themeState: InitState = {
  theme: empty as Koda.ThemeSetting,
  themePreview: false,
}
