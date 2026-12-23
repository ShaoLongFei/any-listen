export const hexToRgb = (hex) => {
  const clean = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex color: ${hex}`)
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

export const rgbSpace = ([r, g, b]) => `rgb(${r} ${g} ${b})`
export const rgbAlpha = ([r, g, b], pct) => `rgb(${r} ${g} ${b} / ${pct}%)`
export const hexAlpha = (hex, alpha) => {
  const [r, g, b] = hexToRgb(hex)
  return `rgb(${r} ${g} ${b} / ${Math.round(alpha * 100)}%)`
}

export const mixRgb = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
]

export const relativeLuminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrastRatio = (hex1, hex2) => {
  const l1 = relativeLuminance(hex1)
  const l2 = relativeLuminance(hex2)
  const [bright, dark] = l1 > l2 ? [l1, l2] : [l2, l1]
  return (bright + 0.05) / (dark + 0.05)
}

const withAlphas = (prefix, rgb) => {
  const out = { [prefix]: rgbSpace(rgb) }
  for (let i = 1; i <= 9; i++) {
    out[`${prefix}-alpha-${i * 100}`] = rgbAlpha(rgb, 100 - i * 10)
  }
  return out
}

export const buildLegacyColors = (skin) => {
  const accentRgb = hexToRgb(skin.accent)
  const paperRgb = hexToRgb(skin.paper)
  const inkRgb = hexToRgb(skin.ink)
  const surfaceRgb = hexToRgb(skin.surface)
  const darkTarget = skin.isDark ? [255, 255, 255] : [18, 12, 16]

  const colors = {
    ...withAlphas('--color-primary', accentRgb),
  }

  for (let i = 1; i <= 10; i++) {
    const t = skin.isDark ? i * 0.055 : i * 0.068
    Object.assign(colors, withAlphas(`--color-primary-dark-${i * 100}`, mixRgb(accentRgb, darkTarget, t)))
  }

  for (let i = 1; i <= 9; i++) {
    const t = Math.min(0.95, 0.14 + i * 0.09)
    Object.assign(colors, withAlphas(`--color-primary-light-${i * 100}`, mixRgb(accentRgb, paperRgb, t)))
  }

  colors['--color-primary-light-1000'] = skin.paper
  for (let i = 1; i <= 9; i++) {
    colors[`--color-primary-light-1000-alpha-${i * 100}`] = rgbAlpha(paperRgb, 100 - i * 10)
  }

  colors['--color-theme'] = skin.accent

  const neutralSteps = [
    1000, 950, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 150, 100, 50, 0,
  ]
  for (const step of neutralSteps) {
    const key = `--color-${String(step).padStart(3, '0')}`
    if (step === 1000) colors[key] = skin.ink
    else if (step === 200) colors[key] = skin.line
    else if (step === 100) colors[key] = skin.side
    else if (step === 50) colors[key] = skin.paper
    else if (step === 0) colors[key] = skin.surface
    else {
      const t = 1 - step / 1000
      colors[key] = rgbSpace(mixRgb(inkRgb, surfaceRgb, t))
    }
  }

  Object.assign(colors, {
    '--color-app-background': skin.side,
    '--color-main-background': skin.paper,
    '--color-content-background': skin.paper,
    '--color-border': skin.line,
    '--color-nav-font': skin.accent,
    '--color-btn-hide': skin.success,
    '--color-btn-min': skin.warning,
    '--color-btn-close': skin.error,
    '--color-badge-primary': skin.accent,
    '--color-badge-secondary': skin.success,
    '--color-badge-tertiary': skin.warning,
    '--color-font': skin.ink,
    '--color-font-label': skin.muted,
    '--color-label': skin.muted,
    '--color-font-warning': skin.warning,
    '--color-font-error': skin.error,
    '--color-error': skin.error,
    '--color-secondary': skin.muted,
    '--color-primary-font': skin.accent,
    '--color-primary-font-hover': skin.accentHover,
    '--color-primary-font-active': skin.accentActive,
    '--color-primary-background': skin.wash,
    '--color-primary-background-hover': skin.washHover,
    '--color-primary-background-selected': skin.wash,
    '--color-primary-background-active': skin.washActive,
    '--color-button-font': skin.accent,
    '--color-button-font-selected': skin.accentActive,
    '--color-button-background': skin.wash,
    '--color-button-background-selected': skin.washActive,
    '--color-button-background-hover': skin.washHover,
    '--color-button-background-active': skin.washActive,
    '--background-image': 'none',
    '--background-image-position': 'center',
    '--background-image-size': 'cover',
    '--background-blur': '0',
  })

  return colors
}
