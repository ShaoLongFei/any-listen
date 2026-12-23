#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildLegacyColors, contrastRatio, hexAlpha, hexToRgb } from './colorBuilder.mjs'
import { SKIN_DEFINITIONS } from './definitions.mjs'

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

const validateSkin = (skin) => {
  for (const bgKey of ['paper', 'surface', 'side']) {
    const ratio = contrastRatio(skin.ink, skin[bgKey])
    if (ratio < 4.5) {
      throw new Error(
        `Skin "${skin.id}" failed WCAG AA contrast (${ratio.toFixed(2)} < 4.5) for ink ${skin.ink} on ${bgKey} ${skin[bgKey]}`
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
  const isIp = skin.group === 'ip'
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
    `  --journal-surface-glass: ${isIp ? hexAlpha(skin.surface, glass.surface) : skin.surface};`,
    `  --journal-side-glass: ${isIp ? hexAlpha(skin.side, glass.side) : skin.side};`,
    `  --journal-toolbar-glass: ${isIp ? hexAlpha(skin.paper, glass.toolbar) : skin.paper};`,
    `  --journal-playbar-glass: ${isIp ? hexAlpha(skin.surface, glass.playbar) : skin.surface};`,
    `  --journal-modal-glass: ${isIp ? hexAlpha(skin.surface, glass.modal) : skin.surface};`,
    `  --journal-glass-blur: ${isIp ? glass.blur : '0px'};`,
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

export const generate = () => {
  const seen = new Set()
  for (const skin of SKIN_DEFINITIONS) {
    if (seen.has(skin.id)) throw new Error(`Duplicate skin id: ${skin.id}`)
    seen.add(skin.id)
    validateSkin(skin)
  }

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

  const metaList = SKIN_DEFINITIONS.map((skin) => ({
    id: skin.id,
    name: skin.name,
    group: skin.group,
    isDark: skin.isDark,
    paper: skin.paper,
    side: skin.side,
    surface: skin.surface,
    ink: skin.ink,
    accent: skin.accent,
    previewGradient: skin.previewGradient,
    hasBackdrop: skin.group === 'ip',
    ...(skin.backdropFile ? { backdropFile: skin.backdropFile } : {}),
    ...(skin.thumbFile ? { thumbFile: skin.thumbFile } : {}),
  }))

  const bootstrapMap = Object.fromEntries(
    metaList.map((s) => [s.id, { k: s.group, d: s.isDark ? 1 : 0, c: s.paper }])
  )

  const metaJs = `// AUTO-GENERATED by packages/shared/theme/skins/generateSkins.mjs — DO NOT EDIT MANUALLY
export const DEFAULT_SKIN_ID = 'journal_b1'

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
  readonly group: 'style' | 'ip'
  readonly isDark: boolean
  readonly paper: string
  readonly side: string
  readonly surface: string
  readonly ink: string
  readonly accent: string
  readonly previewGradient: string
  readonly hasBackdrop: boolean
  readonly backdropFile?: string
  readonly thumbFile?: string
}

export declare const DEFAULT_SKIN_ID: 'journal_b1'
export declare const SKIN_LIST: readonly SkinMeta[]
export declare const SKIN_MAP: Readonly<Record<string, SkinMeta>>
export declare const VALID_SKIN_IDS: readonly string[]
export declare const SKIN_BOOTSTRAP_MAP: Readonly<Record<string, { readonly k: 'style' | 'ip'; readonly d: 0 | 1; readonly c: string }>>
export declare function resolveSkinMeta(skinId?: string | null): SkinMeta
`
  fs.writeFileSync(path.join(themeDir, 'skins-meta.d.ts'), metaDts, 'utf8')

  console.log(`Generated ${SKIN_DEFINITIONS.length} skins into skins-tokens.css & skins-meta.js`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate()
}
