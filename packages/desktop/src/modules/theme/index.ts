import { themeState } from '@any-listen/app/modules/theme'

import { getTheme } from './data'

export const initTheme = async () => {
  Object.assign(themeState, getTheme())
}

export const getThemeSetting = () => {
  return themeState
}

export { themeState }
