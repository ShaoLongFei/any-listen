import { themeState } from '@koda/app/modules/theme'

import { getTheme } from './data'

export const initTheme = async () => {
  Object.assign(themeState, getTheme())
}

export const getThemeSetting = () => {
  return themeState
}

export { themeState }
