#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildLegacyColors, contrastRatio, hexAlpha, hexToRgb } from './colorBuilder.mjs'
import {
  DEFAULT_DARK_SKIN_ID,
  DEFAULT_LIGHT_SKIN_ID,
  DEFAULT_SKIN_ID,
  SKIN_DEFINITIONS,
} from './definitions.mjs'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const themeDir = path.resolve(dirname, '..')

const buildShadows = (skin) => {
  if (skin.isDark) {
    return {
      sm: '0 2px 10px rgb(0 0 0 / 34%)',
      md: '0 10px 28px rgb(0 0 0 / 48%), 0 2px 6px rgb(0 0 0 / 30%)',
      lg: '0 18px 42px rgb(0 0 0 / 58%), 0 4px 10px rgb(0 0 0 / 36%)',
      overlayScrim: 'rgb(0 0 0 / 56%)',
      windowShadow: 'rgb(0 0 0 / 44%)',
    }
  }
  const [r, g, b] = hexToRgb(skin.ink)
  return {
    sm: `0 2px 8px rgb(${r} ${g} ${b} / 8%)`,
    md: `0 8px 24px rgb(${r} ${g} ${b} / 14%), 0 1px 3px rgb(${r} ${g} ${b} / 8%)`,
    lg: `0 14px 36px rgb(${r} ${g} ${b} / 18%), 0 2px 6px rgb(${r} ${g} ${b} / 10%)`,
    overlayScrim: `rgb(${r} ${g} ${b} / 32%)`,
    windowShadow: `rgb(${r} ${g} ${b} / 18%)`,
  }
}

const buildAtmosphericTokens = (skin) => {
  const [ar, ag, ab] = hexToRgb(skin.accent)
  const accentGradient =
    skin.accentGradient ?? `linear-gradient(135deg, ${skin.accent} 0%, ${skin.accentHover} 100%)`
  const accentGradientHover =
    skin.accentGradientHover ?? `linear-gradient(135deg, ${skin.accentHover} 0%, ${skin.accent} 100%)`
  const progressGradient =
    skin.progressGradient ?? `linear-gradient(90deg, ${skin.accentActive} 0%, ${skin.accent} 65%, ${skin.accentHover} 100%)`
  const accentGlow =
    skin.accentGlow ??
    (skin.isDark
      ? `0 5px 16px rgb(${ar} ${ag} ${ab} / 26%)`
      : `0 5px 14px rgb(${ar} ${ag} ${ab} / 20%)`)
  const surfaceHighlight =
    skin.surfaceHighlight ??
    (skin.isDark ? 'inset 0 1px 0 rgb(255 255 255 / 6%)' : 'inset 0 1px 0 rgb(255 255 255 / 72%)')
  const playbarAccentLine =
    skin.playbarAccentLine ??
    `linear-gradient(90deg, transparent 0%, rgb(${ar} ${ag} ${ab} / ${skin.isDark ? '58%' : '42%'}) 50%, transparent 100%)`
  const stageGlow =
    skin.stageGlow ??
    (skin.group === 'ip'
      ? 'none'
      : `radial-gradient(ellipse 62% 52% at 80% 18%, rgb(${ar} ${ag} ${ab} / ${skin.isDark ? '14%' : '9%'}), transparent 64%), radial-gradient(ellipse 58% 52% at 18% 84%, rgb(${ar} ${ag} ${ab} / ${skin.isDark ? '10%' : '6%'}), transparent 66%)`)

  return {
    accentGradient,
    accentGradientHover,
    progressGradient,
    accentGlow,
    surfaceHighlight,
    playbarAccentLine,
    stageGlow,
  }
}

const inferFontStyle = (skin) => {
  if (skin.fontStyle) return skin.fontStyle
  if (skin.fontHeading?.includes('monospace')) return 'mono'
  if (skin.fontHeading?.includes('serif') && !skin.fontHeading?.includes('sans-serif')) return 'serif'
  return 'sans'
}

const inferMaterial = (skin) => {
  if (skin.material) return skin.material
  if (skin.group === 'ip' || skin.glass) return 'glass'
  return 'paper'
}

const validateSkin = (skin) => {
  for (const bgKey of ['paper', 'surface', 'side']) {
    const ratio = contrastRatio(skin.ink, skin[bgKey])
    if (ratio < 4.5) {
      throw new Error(
        `Skin "${skin.id}" failed WCAG AA contrast (${ratio.toFixed(2)} < 4.5) for ink ${skin.ink} on ${bgKey} ${skin[bgKey]}`
      )
    }
    const mutedRatio = contrastRatio(skin.muted, skin[bgKey])
    if (mutedRatio < 4.5) {
      throw new Error(
        `Skin "${skin.id}" failed WCAG AA contrast (${mutedRatio.toFixed(2)} < 4.5) for muted ${skin.muted} on ${bgKey} ${skin[bgKey]}`
      )
    }
  }
  const accentRatio = contrastRatio(skin.accentInk, skin.accent)
  if (accentRatio < 4.5) {
    throw new Error(
      `Skin "${skin.id}" failed WCAG AA contrast (${accentRatio.toFixed(2)} < 4.5) for accentInk ${skin.accentInk} on accent ${skin.accent}`
    )
  }
}

const renderSkinCssBlock = (skin) => {
  const shadows = buildShadows(skin)
  const legacy = buildLegacyColors(skin)
  const atmosphere = buildAtmosphericTokens(skin)
  const isIp = skin.group === 'ip'
  const hasGlass = Boolean(skin.glass)
  const glass = skin.glass ?? { surface: 1, side: 1, toolbar: 1, playbar: 1, modal: 1, blur: '0px' }

  const lines = [
    `:root[data-skin="${skin.id}"] {`,
    `  color-scheme: ${skin.isDark ? 'dark' : 'light'};`,
    `  accent-color: ${skin.accent};`,
    `  --journal-paper: ${skin.paper};`,
    `  --journal-side: ${skin.side};`,
    `  --journal-surface: ${skin.surface};`,
    `  --journal-surface-subtle: ${skin.surfaceSubtle};`,
    `  --journal-wash: ${skin.wash};`,
    `  --journal-wash-soft: ${skin.washSoft};`,
    `  --journal-wash-hover: ${skin.washHover};`,
    `  --journal-wash-active: ${skin.washActive};`,
    `  --journal-ink: ${skin.ink};`,
    `  --journal-muted: ${skin.muted};`,
    `  --journal-subtle: ${skin.subtle};`,
    `  --journal-line: ${skin.line};`,
    `  --journal-line-strong: ${skin.lineStrong};`,
    `  --journal-accent: ${skin.accent};`,
    `  --journal-accent-hover: ${skin.accentHover};`,
    `  --journal-accent-active: ${skin.accentActive};`,
    `  --journal-accent-ink: ${skin.accentInk};`,
    `  --journal-accent-soft: var(--journal-wash);`,
    `  --journal-accent-gradient: ${atmosphere.accentGradient};`,
    `  --journal-accent-gradient-hover: ${atmosphere.accentGradientHover};`,
    `  --journal-progress-gradient: ${atmosphere.progressGradient};`,
    `  --journal-accent-glow: ${atmosphere.accentGlow};`,
    `  --journal-surface-highlight: ${atmosphere.surfaceHighlight};`,
    `  --journal-playbar-accent-line: ${atmosphere.playbarAccentLine};`,
    `  --journal-stage-glow: ${atmosphere.stageGlow};`,
    `  --journal-success: ${skin.success};`,
    `  --journal-success-wash: ${skin.successWash};`,
    `  --journal-warning: ${skin.warning};`,
    `  --journal-warning-wash: ${skin.warningWash};`,
    `  --journal-error: ${skin.error};`,
    `  --journal-danger: var(--journal-error);`,
    `  --journal-error-wash: ${skin.errorWash};`,
    `  --journal-scroll-thumb: ${skin.scrollThumb};`,
    `  --journal-scroll-hover: ${skin.scrollHover};`,
    `  --journal-font-heading: ${skin.fontHeading};`,
    `  --journal-font-body: ${skin.fontBody};`,
    `  --journal-serif: ${skin.fontHeading};`,
    `  --journal-sans: ${skin.fontBody};`,
    `  --journal-radius-xs: ${skin.radii.xs};`,
    `  --journal-radius-sm: ${skin.radii.sm};`,
    `  --journal-radius-md: ${skin.radii.md};`,
    `  --journal-radius-lg: ${skin.radii.lg};`,
    `  --journal-shadow-sm: ${shadows.sm};`,
    `  --journal-shadow-md: ${shadows.md};`,
    `  --journal-shadow-lg: ${shadows.lg};`,
    `  --journal-overlay-scrim: ${shadows.overlayScrim};`,
    `  --journal-window-shadow: ${shadows.windowShadow};`,
    `  --journal-surface-glass: ${hasGlass ? hexAlpha(skin.surface, glass.surface) : skin.surface};`,
    `  --journal-side-glass: ${hasGlass ? hexAlpha(skin.side, glass.side) : skin.side};`,
    `  --journal-toolbar-glass: ${hasGlass ? hexAlpha(skin.paper, glass.toolbar) : skin.paper};`,
    `  --journal-playbar-glass: ${hasGlass ? hexAlpha(skin.surface, glass.playbar) : skin.surface};`,
    `  --journal-modal-glass: ${hasGlass ? hexAlpha(skin.surface, glass.modal) : skin.surface};`,
    `  --journal-glass-blur: ${hasGlass ? glass.blur : '0px'};`,
    `  --journal-paper-texture: ${isIp ? 'none' : (skin.paperTexture ?? 'none')};`,
    `  --journal-paper-texture-size: ${isIp ? 'auto' : (skin.paperTextureSize ?? 'auto')};`,
    `  --journal-paper-texture-position: ${isIp ? '0 0' : (skin.paperTexturePosition ?? '0 0')};`,
    `  --journal-backdrop-scrim: ${isIp ? skin.backdropScrim : 'none'};`,
    `  --journal-playdetail-scrim: ${isIp ? skin.playdetailScrim : 'none'};`,
  ]

  for (const [k, v] of Object.entries(legacy)) {
    lines.push(`  ${k}: ${v};`)
  }

  lines.push('}')
  return lines.join('\n')
}

const renderRootTokensCss = (defaultSkin) => {
  const shadows = buildShadows(defaultSkin)
  const legacy = buildLegacyColors(defaultSkin)
  const atmosphere = buildAtmosphericTokens(defaultSkin)
  const isIp = defaultSkin.group === 'ip'
  const hasGlass = Boolean(defaultSkin.glass)
  const glass = defaultSkin.glass ?? { surface: 1, side: 1, toolbar: 1, playbar: 1, modal: 1, blur: '0px' }

  const rootLines = [
    `/* AUTO-GENERATED by packages/shared/theme/skins/generateSkins.mjs — DO NOT EDIT MANUALLY */`,
    `/* Koda Canonical First-Frame Design Tokens (default: ${defaultSkin.id} "${defaultSkin.name}")`,
    ` * Single source of truth loaded at first frame in:`,
    ` *   1. Device Web (packages/view-main/index.html)`,
    ` *   2. Electron Main Window (packages/view-main/index.html)`,
    ` *   3. Independent Lyric Window (packages/view-lyric/index.html)`,
    ` */`,
    `:root {`,
    `  color-scheme: ${defaultSkin.isDark ? 'dark' : 'light'};`,
    `  accent-color: ${defaultSkin.accent};`,
    ``,
    `  /* Surfaces */`,
    `  --journal-paper: ${defaultSkin.paper};`,
    `  --journal-side: ${defaultSkin.side};`,
    `  --journal-surface: ${defaultSkin.surface};`,
    `  --journal-surface-subtle: ${defaultSkin.surfaceSubtle};`,
    `  --journal-wash: ${defaultSkin.wash};`,
    `  --journal-wash-soft: ${defaultSkin.washSoft};`,
    `  --journal-wash-hover: ${defaultSkin.washHover};`,
    `  --journal-wash-active: ${defaultSkin.washActive};`,
    ``,
    `  /* Ink & Rules */`,
    `  --journal-ink: ${defaultSkin.ink};`,
    `  --journal-muted: ${defaultSkin.muted};`,
    `  --journal-subtle: ${defaultSkin.subtle};`,
    `  --journal-line: ${defaultSkin.line};`,
    `  --journal-line-strong: ${defaultSkin.lineStrong};`,
    ``,
    `  /* Accent & Status */`,
    `  --journal-accent: ${defaultSkin.accent};`,
    `  --journal-accent-hover: ${defaultSkin.accentHover};`,
    `  --journal-accent-active: ${defaultSkin.accentActive};`,
    `  --journal-accent-ink: ${defaultSkin.accentInk};`,
    `  --journal-accent-soft: var(--journal-wash);`,
    `  --journal-accent-gradient: ${atmosphere.accentGradient};`,
    `  --journal-accent-gradient-hover: ${atmosphere.accentGradientHover};`,
    `  --journal-progress-gradient: ${atmosphere.progressGradient};`,
    `  --journal-accent-glow: ${atmosphere.accentGlow};`,
    `  --journal-surface-highlight: ${atmosphere.surfaceHighlight};`,
    `  --journal-playbar-accent-line: ${atmosphere.playbarAccentLine};`,
    `  --journal-stage-glow: ${atmosphere.stageGlow};`,
    `  --journal-success: ${defaultSkin.success};`,
    `  --journal-success-wash: ${defaultSkin.successWash};`,
    `  --journal-warning: ${defaultSkin.warning};`,
    `  --journal-warning-wash: ${defaultSkin.warningWash};`,
    `  --journal-error: ${defaultSkin.error};`,
    `  --journal-danger: var(--journal-error);`,
    `  --journal-error-wash: ${defaultSkin.errorWash};`,
    ``,
    `  /* Scrollbars */`,
    `  --journal-scroll-track: transparent;`,
    `  --journal-scroll-thumb: ${defaultSkin.scrollThumb};`,
    `  --journal-scroll-hover: ${defaultSkin.scrollHover};`,
    ``,
    `  /* Typography */`,
    `  --journal-serif: ${defaultSkin.fontHeading};`,
    `  --journal-sans: ${defaultSkin.fontBody};`,
    `  --journal-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;`,
    `  --journal-text-brand: 1.625rem;`,
    `  --journal-text-hero: clamp(2rem, 3.6vw, 2.75rem);`,
    `  --journal-text-page: clamp(1.5rem, 2.4vw, 1.875rem);`,
    `  --journal-text-section: 1.25rem;`,
    `  --journal-text-body-lg: 0.9375rem;`,
    `  --journal-text-body: 0.875rem;`,
    `  --journal-text-meta: 0.75rem;`,
    ``,
    `  /* Spacing, Radii, Elevation, Icons, Focus & States */`,
    `  --journal-space-1: 4px;`,
    `  --journal-space-2: 8px;`,
    `  --journal-space-3: 12px;`,
    `  --journal-space-4: 16px;`,
    `  --journal-space-5: 24px;`,
    `  --journal-space-6: 32px;`,
    `  --journal-radius-xs: ${defaultSkin.radii.xs};`,
    `  --journal-radius-sm: ${defaultSkin.radii.sm};`,
    `  --journal-radius-md: ${defaultSkin.radii.md};`,
    `  --journal-radius-lg: ${defaultSkin.radii.lg};`,
    `  --journal-shadow-sm: ${shadows.sm};`,
    `  --journal-shadow-md: ${shadows.md};`,
    `  --journal-shadow-lg: ${shadows.lg};`,
    `  --journal-shadow-overlay: var(--journal-shadow-md);`,
    `  --journal-shadow-subtle: var(--journal-shadow-sm);`,
    `  --journal-icon-stroke: 1.6;`,
    `  --journal-focus: var(--journal-accent);`,
    `  --journal-focus-ring: 2px solid var(--journal-accent);`,
    `  --journal-focus-offset: 2px;`,
    `  --journal-disabled-opacity: 0.45;`,
    ``,
    `  /* Skin System Primitives (defaults for ${defaultSkin.id}) */`,
    `  --journal-surface-glass: ${hasGlass ? hexAlpha(defaultSkin.surface, glass.surface) : 'var(--journal-surface)'};`,
    `  --journal-side-glass: ${hasGlass ? hexAlpha(defaultSkin.side, glass.side) : 'var(--journal-side)'};`,
    `  --journal-toolbar-glass: ${hasGlass ? hexAlpha(defaultSkin.paper, glass.toolbar) : 'var(--journal-paper)'};`,
    `  --journal-playbar-glass: ${hasGlass ? hexAlpha(defaultSkin.surface, glass.playbar) : 'var(--journal-surface)'};`,
    `  --journal-modal-glass: ${hasGlass ? hexAlpha(defaultSkin.surface, glass.modal) : 'var(--journal-surface)'};`,
    `  --journal-glass-blur: ${hasGlass ? glass.blur : '0px'};`,
    `  --journal-paper-texture: ${isIp ? 'none' : (defaultSkin.paperTexture ?? 'none')};`,
    `  --journal-paper-texture-size: ${isIp ? 'auto' : (defaultSkin.paperTextureSize ?? 'auto')};`,
    `  --journal-paper-texture-position: ${isIp ? '0 0' : (defaultSkin.paperTexturePosition ?? '0 0')};`,
    `  --journal-backdrop-scrim: ${isIp ? defaultSkin.backdropScrim : 'none'};`,
    `  --journal-playdetail-scrim: ${isIp ? defaultSkin.playdetailScrim : 'none'};`,
    `  --journal-font-heading: var(--journal-serif);`,
    `  --journal-font-body: var(--journal-sans);`,
    `  --journal-overlay-scrim: ${shadows.overlayScrim};`,
    `  --journal-window-shadow: ${shadows.windowShadow};`,
    ``,
    `  /* Transitional UI aliases */`,
    `  --ui-space-1: var(--journal-space-1);`,
    `  --ui-space-2: var(--journal-space-2);`,
    `  --ui-space-3: var(--journal-space-3);`,
    `  --ui-space-4: var(--journal-space-4);`,
    `  --ui-space-5: var(--journal-space-5);`,
    `  --ui-radius-sm: var(--journal-radius-sm);`,
    `  --ui-radius-md: var(--journal-radius-md);`,
    `  --ui-surface-elevated: var(--journal-surface);`,
    `  --ui-shadow-elevated: var(--journal-shadow-overlay);`,
    ``,
    `  /* Legacy Theme Variable Compatibility Mapping (auto-synced to default skin) */`,
  ]

  const semanticOverrides = {
    '--color-theme': 'var(--journal-accent)',
    '--color-app-background': 'var(--journal-side)',
    '--color-main-background': 'var(--journal-paper)',
    '--color-content-background': 'var(--journal-paper)',
    '--color-border': 'var(--journal-line)',
    '--color-nav-font': 'var(--journal-accent)',
    '--color-btn-hide': 'var(--journal-success)',
    '--color-btn-min': 'var(--journal-warning)',
    '--color-btn-close': 'var(--journal-error)',
    '--color-badge-primary': 'var(--journal-accent)',
    '--color-badge-secondary': 'var(--journal-success)',
    '--color-badge-tertiary': 'var(--journal-warning)',
    '--color-font': 'var(--journal-ink)',
    '--color-font-label': 'var(--journal-muted)',
    '--color-label': 'var(--journal-muted)',
    '--color-font-warning': 'var(--journal-warning)',
    '--color-font-error': 'var(--journal-error)',
    '--color-error': 'var(--journal-error)',
    '--color-secondary': 'var(--journal-muted)',
    '--color-primary-font': 'var(--journal-accent)',
    '--color-primary-font-hover': 'var(--journal-accent-hover)',
    '--color-primary-font-active': 'var(--journal-accent-active)',
    '--color-primary-background': 'var(--journal-wash)',
    '--color-primary-background-hover': 'var(--journal-wash-hover)',
    '--color-primary-background-selected': 'var(--journal-wash)',
    '--color-primary-background-active': 'var(--journal-wash-active)',
    '--color-button-font': 'var(--journal-accent)',
    '--color-button-font-selected': 'var(--journal-accent-active)',
    '--color-button-background': 'var(--journal-wash)',
    '--color-button-background-selected': 'var(--journal-wash-active)',
    '--color-button-background-hover': 'var(--journal-wash-hover)',
    '--color-button-background-active': 'var(--journal-wash-active)',
  }

  for (const [k, v] of Object.entries(legacy)) {
    rootLines.push(`  ${k}: ${semanticOverrides[k] ?? v};`)
  }

  rootLines.push(`}`)
  rootLines.push(`
/* Global root interaction & accessibility defaults */
:where(a, button, input, select, textarea, summary, [tabindex]):focus-visible {
  outline: var(--journal-focus-ring);
  outline-offset: var(--journal-focus-offset);
}

:root {
  scrollbar-color: var(--journal-scroll-thumb) var(--journal-scroll-track);
}

/* Pure-CSS atmospheric surface texture (CSP-safe) */
body {
  background-color: var(--journal-paper);
  background-image: var(--journal-paper-texture);
  background-size: var(--journal-paper-texture-size);
  background-position: var(--journal-paper-texture-position);
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}

@media (forced-colors: active) {
  :root {
    scrollbar-color: auto;
  }

  :where(a, button, input, select, textarea, summary, [tabindex]):focus-visible {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }

  :where(button, input, select, textarea, [role='button'], [role='checkbox'], [role='radio'], [role='switch'], [role='tab']) {
    forced-color-adjust: auto;
  }
}`)

  return `${rootLines.join('\n')}\n`
}

export const generate = () => {
  const seen = new Set()
  for (const skin of SKIN_DEFINITIONS) {
    if (seen.has(skin.id)) throw new Error(`Duplicate skin id: ${skin.id}`)
    seen.add(skin.id)
    validateSkin(skin)
  }

  for (const requiredId of [DEFAULT_SKIN_ID, DEFAULT_LIGHT_SKIN_ID, DEFAULT_DARK_SKIN_ID]) {
    if (!seen.has(requiredId)) {
      throw new Error(`Missing required default skin id: ${requiredId}`)
    }
  }

  const defaultSkin = SKIN_DEFINITIONS.find((s) => s.id === DEFAULT_SKIN_ID)
  fs.writeFileSync(path.join(themeDir, 'journal-tokens.css'), renderRootTokensCss(defaultSkin), 'utf8')

  const cssHeader = [
    '/* AUTO-GENERATED by packages/shared/theme/skins/generateSkins.mjs — DO NOT EDIT MANUALLY */',
    '/* Edit packages/shared/theme/skins/definitions.mjs and run `pnpm build:skins`. */',
    '',
  ].join('\n')

  const cssBody = SKIN_DEFINITIONS.map(renderSkinCssBlock).join('\n\n')
  const ipRules = `
:root[data-skin-kind="ip"] body {
  background-color: var(--journal-paper);
  background-image: none;
}
`
  fs.writeFileSync(path.join(themeDir, 'skins-tokens.css'), `${cssHeader}${cssBody}\n${ipRules}`, 'utf8')

  const metaList = SKIN_DEFINITIONS.map((skin) => {
    const atmosphere = buildAtmosphericTokens(skin)
    return {
      id: skin.id,
      name: skin.name,
      tagline: skin.tagline ?? (skin.group === 'ip' ? '联名插画 · 磨砂玻璃' : skin.isDark ? '深色质感风格' : '浅色质感风格'),
      group: skin.group,
      material: inferMaterial(skin),
      fontStyle: inferFontStyle(skin),
      isDark: skin.isDark,
      paper: skin.paper,
      side: skin.side,
      surface: skin.surface,
      ink: skin.ink,
      accent: skin.accent,
      accentGradient: atmosphere.accentGradient,
      progressGradient: atmosphere.progressGradient,
      radiusMd: skin.radii.md,
      previewGradient: skin.previewGradient,
      hasBackdrop: skin.group === 'ip',
      ...(skin.backdropFile ? { backdropFile: skin.backdropFile } : {}),
      ...(skin.thumbFile ? { thumbFile: skin.thumbFile } : {}),
    }
  })

  const bootstrapMap = Object.fromEntries(
    metaList.map((s) => [s.id, { k: s.group, d: s.isDark ? 1 : 0, c: s.paper }])
  )

  const metaJs = `// AUTO-GENERATED by packages/shared/theme/skins/generateSkins.mjs — DO NOT EDIT MANUALLY
export const DEFAULT_SKIN_ID = '${DEFAULT_SKIN_ID}'
export const DEFAULT_LIGHT_SKIN_ID = '${DEFAULT_LIGHT_SKIN_ID}'
export const DEFAULT_DARK_SKIN_ID = '${DEFAULT_DARK_SKIN_ID}'
export const DEFAULT_THEME_COLOR = '${defaultSkin.paper}'

export const SKIN_LIST = Object.freeze(${JSON.stringify(metaList, null, 2)}.map((item) => Object.freeze(item)))

export const SKIN_MAP = Object.freeze(Object.fromEntries(SKIN_LIST.map((item) => [item.id, item])))

export const VALID_SKIN_IDS = Object.freeze(SKIN_LIST.map((item) => item.id))

export const SKIN_BOOTSTRAP_MAP = Object.freeze(${JSON.stringify(bootstrapMap)})

export const resolveSkinMeta = (skinId) => {
  if (typeof skinId === 'string' && Object.prototype.hasOwnProperty.call(SKIN_MAP, skinId)) {
    return SKIN_MAP[skinId]
  }
  return SKIN_MAP[DEFAULT_SKIN_ID]
}
`
  fs.writeFileSync(path.join(themeDir, 'skins-meta.js'), metaJs, 'utf8')

  const metaDts = `// AUTO-GENERATED by packages/shared/theme/skins/generateSkins.mjs — DO NOT EDIT MANUALLY
export interface SkinMeta {
  readonly id: string
  readonly name: string
  readonly tagline: string
  readonly group: 'style' | 'ip'
  readonly material: 'glass' | 'paper' | 'analog'
  readonly fontStyle: 'sans' | 'serif' | 'mono'
  readonly isDark: boolean
  readonly paper: string
  readonly side: string
  readonly surface: string
  readonly ink: string
  readonly accent: string
  readonly accentGradient: string
  readonly progressGradient: string
  readonly radiusMd: string
  readonly previewGradient: string
  readonly hasBackdrop: boolean
  readonly backdropFile?: string
  readonly thumbFile?: string
}

export declare const DEFAULT_SKIN_ID: '${DEFAULT_SKIN_ID}'
export declare const DEFAULT_LIGHT_SKIN_ID: '${DEFAULT_LIGHT_SKIN_ID}'
export declare const DEFAULT_DARK_SKIN_ID: '${DEFAULT_DARK_SKIN_ID}'
export declare const DEFAULT_THEME_COLOR: '${defaultSkin.paper}'
export declare const SKIN_LIST: readonly SkinMeta[]
export declare const SKIN_MAP: Readonly<Record<string, SkinMeta>>
export declare const VALID_SKIN_IDS: readonly string[]
export declare const SKIN_BOOTSTRAP_MAP: Readonly<Record<string, { readonly k: 'style' | 'ip'; readonly d: 0 | 1; readonly c: string }>>
export declare function resolveSkinMeta(skinId?: string | null): SkinMeta
`
  fs.writeFileSync(path.join(themeDir, 'skins-meta.d.ts'), metaDts, 'utf8')

  console.log(`Generated ${SKIN_DEFINITIONS.length} skins into journal-tokens.css, skins-tokens.css & skins-meta.js`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate()
}
