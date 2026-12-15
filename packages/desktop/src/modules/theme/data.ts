import { STORE_NAMES } from '@any-listen/common/constants'
import themes from '@any-listen/theme/index.json'
import { getJournalThemeSetting } from '@any-listen/theme/journal.js'

import { appState } from '@/app'
import { getStore } from '@/shared/store'
import { joinPath } from '@/shared/utils'

let userThemes: AnyListen.Theme[]
export const getAllThemes = () => {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  userThemes ??= getStore(STORE_NAMES.THEME).get<AnyListen.Theme[]>('themes') ?? []
  return {
    themes,
    userThemes,
    dataPath: joinPath(appState.dataPath, 'theme_images'),
  }
}

export const saveTheme = (theme: AnyListen.Theme) => {
  const targetTheme = userThemes.find((t) => t.id === theme.id)
  if (targetTheme) Object.assign(targetTheme, theme)
  else userThemes.push(theme)
  getStore(STORE_NAMES.THEME).set('themes', userThemes)
}

export const removeTheme = (id: string) => {
  const index = userThemes.findIndex((t) => t.id === id)
  if (index < 0) return
  userThemes.splice(index, 1)
  getStore(STORE_NAMES.THEME).set('themes', userThemes)
}

export const getTheme = (): AnyListen.ThemeSetting => {
  // Fixed B1 "唱片月刊" appearance: ignore legacy theme.id, auto system theme,
  // holiday defaults, and custom theme backgrounds while preserving stored data.
  return getJournalThemeSetting()
}
