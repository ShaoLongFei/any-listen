export declare const DEFAULT_THEME_ID: 'koda_aurora_night'
export declare const DEFAULT_THEME_SETTING: Readonly<{
  id: string
  name: string
  isDark: boolean
  colors: Readonly<Record<string, string>>
}>
export declare function getDefaultThemeSetting(): {
  id: string
  name: string
  isDark: boolean
  colors: Record<string, string>
}
export declare const JOURNAL_THEME_ID: 'journal_b1'
export declare const JOURNAL_THEME_NAME: string
export declare const JOURNAL_TOKENS: Record<string, string>
export declare const JOURNAL_LEGACY_THEME_COLORS: Record<string, string>
export declare const JOURNAL_THEME_SETTING: Readonly<{
  id: 'journal_b1'
  name: string
  isDark: false
  colors: Readonly<Record<string, string>>
}>
export declare function getJournalThemeSetting(): {
  id: 'journal_b1'
  name: string
  isDark: false
  colors: Record<string, string>
}
export declare function resolveSkinThemeSetting(skinId?: string | null): {
  id: string
  name: string
  isDark: boolean
  colors: Record<string, string>
}
