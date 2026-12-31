import { buildLegacyColors } from './skins/colorBuilder.mjs'
import { DEFAULT_SKIN_ID, SKIN_DEFINITIONS } from './skins/definitions.mjs'
import { resolveSkinMeta } from './skins-meta.js'

export const DEFAULT_THEME_ID = DEFAULT_SKIN_ID
export const JOURNAL_THEME_ID = 'journal_b1'
export const JOURNAL_THEME_NAME = '唱片月刊'

export const JOURNAL_TOKENS = {
  '--journal-paper': '#faf6ed',
  '--journal-side': '#f1eadf',
  '--journal-surface': '#fffbf4',
  '--journal-surface-subtle': '#f5efe4',
  '--journal-wash': '#eadbd5',
  '--journal-wash-hover': '#efe4db',
  '--journal-wash-active': '#e4d1c8',
  '--journal-ink': '#322d29',
  '--journal-muted': '#71645c',
  '--journal-subtle': '#8b7d72',
  '--journal-line': '#d9cfc1',
  '--journal-line-strong': '#c4b6a4',
  '--journal-accent': '#883449',
  '--journal-accent-hover': '#73293c',
  '--journal-accent-active': '#5f2131',
  '--journal-accent-ink': '#fffbf4',
  '--journal-success': '#52684d',
  '--journal-success-wash': '#e8efe6',
  '--journal-warning': '#8f6224',
  '--journal-warning-wash': '#f4ead9',
  '--journal-error': '#a43e36',
  '--journal-error-wash': '#f6e4e2',
  '--journal-scroll-track': 'transparent',
  '--journal-scroll-thumb': '#938578',
  '--journal-scroll-hover': '#756557',
}

const withAlphas = (prefix, r, g, b) => {
  const out = { [prefix]: `rgb(${r} ${g} ${b})` }
  for (let i = 1; i <= 9; i++) {
    out[`${prefix}-alpha-${i * 100}`] = `rgb(${r} ${g} ${b} / ${100 - i * 10}%)`
  }
  return out
}

export const JOURNAL_LEGACY_THEME_COLORS = {
  ...withAlphas('--color-primary', 136, 52, 73),
  ...withAlphas('--color-primary-dark-100', 122, 47, 66),
  ...withAlphas('--color-primary-dark-200', 110, 42, 59),
  ...withAlphas('--color-primary-dark-300', 99, 38, 53),
  ...withAlphas('--color-primary-dark-400', 89, 34, 48),
  ...withAlphas('--color-primary-dark-500', 80, 31, 43),
  ...withAlphas('--color-primary-dark-600', 72, 27, 39),
  ...withAlphas('--color-primary-dark-700', 65, 24, 35),
  ...withAlphas('--color-primary-dark-800', 59, 22, 32),
  ...withAlphas('--color-primary-dark-900', 53, 19, 28),
  ...withAlphas('--color-primary-dark-1000', 48, 17, 25),

  ...withAlphas('--color-primary-light-100', 159, 87, 104),
  ...withAlphas('--color-primary-light-200', 180, 121, 134),
  ...withAlphas('--color-primary-light-300', 199, 152, 162),
  ...withAlphas('--color-primary-light-400', 216, 181, 186),
  ...withAlphas('--color-primary-light-500', 228, 202, 202),
  ...withAlphas('--color-primary-light-600', 234, 219, 213),
  ...withAlphas('--color-primary-light-700', 239, 228, 219),
  ...withAlphas('--color-primary-light-800', 241, 234, 223),
  ...withAlphas('--color-primary-light-900', 246, 240, 230),
  '--color-primary-light-1000': '#faf6ed',
  '--color-primary-light-1000-alpha-100': 'rgb(250 246 237 / 90%)',
  '--color-primary-light-1000-alpha-200': 'rgb(250 246 237 / 80%)',
  '--color-primary-light-1000-alpha-300': 'rgb(250 246 237 / 70%)',
  '--color-primary-light-1000-alpha-400': 'rgb(250 246 237 / 60%)',
  '--color-primary-light-1000-alpha-500': 'rgb(250 246 237 / 50%)',
  '--color-primary-light-1000-alpha-600': 'rgb(250 246 237 / 40%)',
  '--color-primary-light-1000-alpha-700': 'rgb(250 246 237 / 30%)',
  '--color-primary-light-1000-alpha-800': 'rgb(250 246 237 / 20%)',
  '--color-primary-light-1000-alpha-900': 'rgb(250 246 237 / 10%)',

  '--color-theme': '#883449',

  '--color-1000': '#322d29',
  '--color-950': '#3b3530',
  '--color-900': '#453e38',
  '--color-850': '#322d29',
  '--color-800': '#584f48',
  '--color-750': '#655a52',
  '--color-700': '#71645c',
  '--color-650': '#7b6e65',
  '--color-600': '#86786e',
  '--color-550': '#71645c',
  '--color-500': '#938578',
  '--color-450': '#71645c',
  '--color-400': '#8b7d72',
  '--color-350': '#a89a8d',
  '--color-300': '#8b7d72',
  '--color-250': '#a6988b',
  '--color-200': '#d9cfc1',
  '--color-150': '#e5dccf',
  '--color-100': '#f1eadf',
  '--color-050': '#faf6ed',
  '--color-000': '#fffbf4',

  '--color-app-background': '#f1eadf',
  '--color-main-background': '#faf6ed',
  '--color-content-background': '#faf6ed',
  '--color-border': '#d9cfc1',
  '--color-nav-font': '#883449',
  '--color-btn-hide': '#52684d',
  '--color-btn-min': '#8f6224',
  '--color-btn-close': '#a43e36',
  '--color-badge-primary': '#883449',
  '--color-badge-secondary': '#52684d',
  '--color-badge-tertiary': '#8f6224',
  '--color-font': '#322d29',
  '--color-font-label': '#71645c',
  '--color-label': '#71645c',
  '--color-font-warning': '#8f6224',
  '--color-font-error': '#a43e36',
  '--color-error': '#a43e36',
  '--color-secondary': '#71645c',
  '--color-primary-font': '#883449',
  '--color-primary-font-hover': '#73293c',
  '--color-primary-font-active': '#5f2131',
  '--color-primary-background': '#eadbd5',
  '--color-primary-background-hover': '#efe4db',
  '--color-primary-background-selected': '#eadbd5',
  '--color-primary-background-active': '#e4d1c8',
  '--color-button-font': '#883449',
  '--color-button-font-selected': '#5f2131',
  '--color-button-background': '#eadbd5',
  '--color-button-background-selected': '#e4d1c8',
  '--color-button-background-hover': '#efe4db',
  '--color-button-background-active': '#e4d1c8',
  '--background-image': 'none',
  '--background-image-position': 'center',
  '--background-image-size': 'cover',
  '--background-blur': '0',
}

export const JOURNAL_THEME_SETTING = Object.freeze({
  id: JOURNAL_THEME_ID,
  name: JOURNAL_THEME_NAME,
  isDark: false,
  colors: Object.freeze({ ...JOURNAL_LEGACY_THEME_COLORS }),
})

export const getJournalThemeSetting = () => ({
  id: JOURNAL_THEME_ID,
  name: JOURNAL_THEME_NAME,
  isDark: false,
  colors: { ...JOURNAL_LEGACY_THEME_COLORS },
})

const SKIN_DEF_MAP = Object.fromEntries(SKIN_DEFINITIONS.map((skin) => [skin.id, skin]))

const defaultSkinDef = SKIN_DEF_MAP[DEFAULT_SKIN_ID]
const defaultLegacyColors = Object.freeze(buildLegacyColors(defaultSkinDef))

export const DEFAULT_THEME_SETTING = Object.freeze({
  id: defaultSkinDef.id,
  name: defaultSkinDef.name,
  isDark: defaultSkinDef.isDark,
  colors: defaultLegacyColors,
})

export const getDefaultThemeSetting = () => ({
  id: defaultSkinDef.id,
  name: defaultSkinDef.name,
  isDark: defaultSkinDef.isDark,
  colors: { ...defaultLegacyColors },
})

export const resolveSkinThemeSetting = (skinId) => {
  const meta = resolveSkinMeta(skinId)
  if (meta.id === JOURNAL_THEME_ID) {
    return getJournalThemeSetting()
  }
  const def = SKIN_DEF_MAP[meta.id]
  if (!def) {
    return getDefaultThemeSetting()
  }
  return {
    id: def.id,
    name: def.name,
    isDark: def.isDark,
    colors: buildLegacyColors(def),
  }
}
