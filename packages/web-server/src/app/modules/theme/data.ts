import { getJournalThemeSetting } from '@koda/theme/journal.js'

export const getTheme = (): Koda.ThemeSetting => {
  return getJournalThemeSetting()
}
