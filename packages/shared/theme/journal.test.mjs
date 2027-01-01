import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_THEME_ID,
  DEFAULT_THEME_SETTING,
  JOURNAL_LEGACY_THEME_COLORS,
  JOURNAL_THEME_ID,
  JOURNAL_THEME_SETTING,
  getDefaultThemeSetting,
  getJournalThemeSetting,
} from './journal.js'

const tokensCssUrl = new URL('./journal-tokens.css', import.meta.url)

test('canonical B1 theme object stays backward-compatible while default theme is Koda Aurora Night', () => {
  assert.equal(JOURNAL_THEME_ID, 'journal_b1')
  assert.equal(JOURNAL_THEME_SETTING.isDark, false)
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-primary'], 'rgb(136 52 73)')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-primary-light-1000'], '#faf6ed')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-content-background'], '#faf6ed')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-app-background'], '#f1eadf')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--background-image'], 'none')
  assert.deepEqual(getJournalThemeSetting().colors, JOURNAL_LEGACY_THEME_COLORS)

  assert.equal(DEFAULT_THEME_ID, 'koda_aurora_night')
  assert.equal(DEFAULT_THEME_SETTING.id, 'koda_aurora_night')
  assert.equal(DEFAULT_THEME_SETTING.isDark, true)
  assert.equal(DEFAULT_THEME_SETTING.colors['--color-primary'], 'rgb(255 120 130)')
  assert.equal(DEFAULT_THEME_SETTING.colors['--color-primary-light-1000'], '#110e1c')
  assert.equal(DEFAULT_THEME_SETTING.colors['--color-content-background'], '#110e1c')
  assert.equal(DEFAULT_THEME_SETTING.colors['--color-app-background'], '#161224')
  assert.deepEqual(getDefaultThemeSetting().colors, DEFAULT_THEME_SETTING.colors)
})

test('journal-tokens.css contains Koda Aurora Night default palette, accessibility rules and legacy compatibility mapping', async () => {
  const css = await readFile(tokensCssUrl, 'utf8')
  for (const required of [
    'color-scheme: dark',
    '--journal-paper: #110e1c',
    '--journal-side: #161224',
    '--journal-surface: #1d1830',
    '--journal-ink: #f4f0fa',
    '--journal-muted: #b2a8c9',
    '--journal-line: #2b2442',
    '--journal-accent: #ff7882',
    '--journal-accent-gradient:',
    '--journal-progress-gradient:',
    '--journal-accent-glow:',
    '--journal-surface-highlight:',
    '--journal-playbar-accent-line:',
    '--journal-stage-glow:',
    '--journal-glass-blur: 18px',
    '--journal-wash: #2f203d',
    '--journal-scroll-thumb: #483d6b',
    '--journal-success: #4ad4a0',
    '--journal-error: #ff7a93',
    ':focus-visible',
    '@media (prefers-reduced-motion: reduce)',
    '@media (forced-colors: active)',
    '--color-primary: rgb(255 120 130)',
    '--color-primary-light-1000: #110e1c',
    '--color-content-background: var(--journal-paper)',
  ]) {
    assert.ok(css.includes(required), `Missing token or rule: ${required}`)
  }
})

test('defaultSetting defaults to Koda Aurora Night and never activates holiday happy_new_year skin even in January', async () => {
  const origGetMonth = Date.prototype.getMonth
  Date.prototype.getMonth = () => 0 // January
  try {
    const mod = await import(`../common/defaultSetting.ts?janTest=${Date.now()}`)
    assert.equal(mod.default['theme.id'], 'koda_aurora_night')
    assert.equal(mod.default['theme.lightId'], 'koda_aurora')
    assert.equal(mod.default['theme.darkId'], 'koda_aurora_night')
    assert.notEqual(mod.default['theme.id'], 'happy_new_year')
    assert.equal(mod.default['playDetail.isDynamicBackground'], false)
    assert.equal(mod.default['playDetail.coverStyle'], 'cd')
  } finally {
    Date.prototype.getMonth = origGetMonth
  }
})

test('built view-main and view-lyric HTML inline Koda Aurora Night + all skin tokens at first frame without dom_style injection', async () => {
  for (const rel of ['../../../build/public/index.html', '../../../build/public/lyric/index.html']) {
    const html = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(html.includes('id="journal-theme-tokens"') || html.includes('id=journal-theme-tokens'), `${rel} missing #journal-theme-tokens`)
    assert.ok(html.includes('--journal-paper:#110e1c') || html.includes('--journal-paper: #110e1c'), `${rel} missing Koda Aurora Night paper token`)
    assert.ok(html.includes('data-skin=koda_aurora_night') || html.includes('data-skin="koda_aurora_night"'), `${rel} missing koda_aurora_night skin CSS`)
    assert.ok(html.includes('data-skin=koda_aurora') || html.includes('data-skin="koda_aurora"'), `${rel} missing koda_aurora skin CSS`)
    assert.ok(html.includes('data-skin=midnight_vinyl') || html.includes('data-skin="midnight_vinyl"'), `${rel} missing midnight_vinyl skin CSS`)
    assert.ok(html.includes('data-skin=ip_spongebob') || html.includes('data-skin="ip_spongebob"'), `${rel} missing ip_spongebob skin CSS`)
    assert.ok(html.includes('koda_aurora_night'), `${rel} missing koda_aurora_night default bootstrap id`)
    assert.ok(html.includes('koda:v1:skin-id'), `${rel} missing versioned koda:v1:skin-id localStorage bootstrap key`)
    assert.ok(!html.includes('any-listen.skin-id'), `${rel} must not contain legacy any-listen.skin-id key`)
    assert.ok(html.includes('Content-Security-Policy'), `${rel} missing CSP header`)
    assert.ok(!html.includes('dom_style'), `${rel} should not dynamically inject dom_style theme overrides`)
  }
  const mainHtml = await readFile(new URL('../../../build/public/index.html', import.meta.url), 'utf8')
  assert.ok(
    mainHtml.includes('content="#110e1c"') || mainHtml.includes('content=#110e1c'),
    'view-main index.html missing dark #110e1c theme-color meta'
  )
})

test('view-lyric theme action syncs data-skin without clobbering user lyric colors', async () => {
  const src = await readFile(new URL('../../view-lyric/src/modules/theme/store/action.ts', import.meta.url), 'utf8')
  assert.ok(src.includes('applySkin'), 'view-lyric theme action should call applySkin')
  assert.ok(!src.includes('--color-lyric-played'), 'view-lyric theme action must not overwrite --color-lyric-played')
  assert.ok(!src.includes('--color-lyric-unplay'), 'view-lyric theme action must not overwrite --color-lyric-unplay')
})

test('every --journal-* custom property referenced in UI sources is defined in journal-tokens.css', async () => {
  const css = await readFile(tokensCssUrl, 'utf8')
  const defined = new Set([...css.matchAll(/(--journal-[a-z0-9-]+)\s*:/g)].map((m) => m[1]))
  const packagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const roots = [
    path.join(packagesDir, 'view-main/src'),
    path.join(packagesDir, 'view-lyric/src'),
  ]
  const undefinedRefs = new Map()
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (/\.(svelte|less|css|ts|js|html)$/.test(entry.name)) {
        const text = await readFile(full, 'utf8')
        for (const match of text.matchAll(/var\((--journal-[a-z0-9-]+)/g)) {
          if (!defined.has(match[1])) {
            undefinedRefs.set(match[1], path.relative(packagesDir, full))
          }
        }
      }
    }
  }
  for (const root of roots) await walk(root)
  assert.deepEqual([...undefinedRefs.entries()], [], 'Undefined --journal-* CSS custom properties found')
})

const hexToRgb = (hex) => {
  const clean = hex.trim().replace(/^#/, '')
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got ${hex}`)
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

const relativeLuminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrastRatio = (hex1, hex2) => {
  const l1 = relativeLuminance(hex1)
  const l2 = relativeLuminance(hex2)
  const [bright, dark] = l1 > l2 ? [l1, l2] : [l2, l1]
  return (bright + 0.05) / (dark + 0.05)
}

test('SKIN_LIST exposes all 16 curated skins (6 masterpiece style + 10 ip) with koda_aurora_night default and pruned IDs falling back cleanly', async () => {
  const {
    DEFAULT_DARK_SKIN_ID,
    DEFAULT_LIGHT_SKIN_ID,
    DEFAULT_SKIN_ID,
    DEFAULT_THEME_COLOR,
    SKIN_LIST,
    SKIN_MAP,
    VALID_SKIN_IDS,
    resolveSkinMeta,
  } = await import('./skins-meta.js')
  const { resolveSkinThemeSetting } = await import('./journal.js')

  const expectedStyle = [
    'koda_aurora_night',
    'koda_aurora',
    'journal_b1',
    'midnight_vinyl',
    'forest_sage',
    'retro_tape',
  ]
  const expectedIp = [
    'ip_spongebob',
    'ip_doraemon',
    'ip_hok',
    'ip_fanren',
    'ip_ghibli_summer',
    'ip_pokemon',
    'ip_star_rail',
    'ip_one_piece',
    'ip_genshin',
    'ip_hearthstone',
  ]

  assert.equal(DEFAULT_SKIN_ID, 'koda_aurora_night')
  assert.equal(DEFAULT_LIGHT_SKIN_ID, 'koda_aurora')
  assert.equal(DEFAULT_DARK_SKIN_ID, 'koda_aurora_night')
  assert.equal(DEFAULT_THEME_COLOR, '#110e1c')

  assert.equal(SKIN_LIST.length, 16)
  assert.equal(SKIN_LIST[0].id, 'koda_aurora_night')
  assert.equal(SKIN_LIST[1].id, 'koda_aurora')
  assert.equal(SKIN_LIST[2].id, 'journal_b1')
  assert.deepEqual(SKIN_LIST.filter((s) => s.group === 'style').map((s) => s.id), expectedStyle)
  assert.deepEqual(SKIN_LIST.filter((s) => s.group === 'ip').map((s) => s.id), expectedIp)
  assert.deepEqual(VALID_SKIN_IDS, [...expectedStyle, ...expectedIp])
  assert.equal(Object.keys(SKIN_MAP).length, 16)

  assert.equal(resolveSkinMeta('koda_aurora_night').name, '声章极光 · 夜')
  assert.equal(resolveSkinMeta('koda_aurora').name, '声章极光 · 昼')
  assert.equal(resolveSkinMeta('forest_sage').name, '松雾琉璃')
  assert.equal(resolveSkinMeta('retro_tape').name, '工业磁带')
  assert.equal(resolveSkinMeta('ip_ghibli_summer').name, '宫崎骏')
  assert.equal(resolveSkinMeta('ip_pokemon').name, '皮卡丘')
  assert.equal(resolveSkinMeta('ip_star_rail').name, '星穹铁道')
  assert.equal(resolveSkinMeta('ip_one_piece').name, '海贼王')
  assert.equal(resolveSkinMeta('ip_genshin').name, '原神')
  assert.equal(resolveSkinMeta('ip_hearthstone').name, '炉石传说')

  assert.equal(resolveSkinMeta(null).id, 'koda_aurora_night')
  assert.equal(resolveSkinMeta('nonexistent_deleted_skin').id, 'koda_aurora_night')
  assert.equal(resolveSkinMeta('morning_mist').id, 'koda_aurora_night')
  assert.equal(resolveSkinMeta('neon_night').id, 'koda_aurora_night')
  assert.equal(resolveSkinMeta('ink_xuan').id, 'koda_aurora_night')
  assert.equal(resolveSkinMeta('journal_b1').id, 'journal_b1')

  const darkTheme = resolveSkinThemeSetting('midnight_vinyl')
  assert.equal(darkTheme.id, 'midnight_vinyl')
  assert.equal(darkTheme.isDark, true)
  assert.equal(darkTheme.colors['--color-primary-light-1000'], '#121110')

  const b1Theme = resolveSkinThemeSetting('journal_b1')
  assert.equal(b1Theme.id, 'journal_b1')
  assert.equal(b1Theme.isDark, false)
  assert.equal(b1Theme.colors['--color-primary-light-1000'], '#faf6ed')

  const fallbackTheme = resolveSkinThemeSetting('deleted_id')
  assert.equal(fallbackTheme.id, 'koda_aurora_night')
  assert.equal(fallbackTheme.isDark, true)
  assert.equal(fallbackTheme.colors['--color-primary-light-1000'], '#110e1c')
})

test('skins-tokens.css defines all 16 skins with required tokens and WCAG AA contrast >= 4.5', async () => {
  const { SKIN_LIST } = await import('./skins-meta.js')
  const css = await readFile(new URL('./skins-tokens.css', import.meta.url), 'utf8')

  for (const skin of SKIN_LIST) {
    const header = `:root[data-skin="${skin.id}"]`
    const idx = css.indexOf(header)
    assert.ok(idx !== -1, `Missing CSS block ${header}`)
    const endIdx = css.indexOf('}', idx)
    const block = css.slice(idx, endIdx + 1)

    assert.ok(
      block.includes(`color-scheme: ${skin.isDark ? 'dark' : 'light'}`),
      `${skin.id} missing matching color-scheme`
    )
    for (const token of [
      '--journal-surface-glass:',
      '--journal-side-glass:',
      '--journal-toolbar-glass:',
      '--journal-playbar-glass:',
      '--journal-glass-blur:',
      '--journal-accent-gradient:',
      '--journal-progress-gradient:',
      '--journal-accent-glow:',
      '--journal-surface-highlight:',
      '--journal-playbar-accent-line:',
      '--journal-stage-glow:',
      '--journal-paper-texture:',
      '--journal-backdrop-scrim:',
      '--journal-playdetail-scrim:',
      '--journal-font-heading:',
      '--journal-font-body:',
      '--color-primary:',
      '--color-000:',
      '--color-1000:',
    ]) {
      assert.ok(block.includes(token), `${skin.id} missing ${token}`)
    }

    for (const bgKey of ['paper', 'surface', 'side']) {
      const ratio = contrastRatio(skin.ink, skin[bgKey])
      assert.ok(
        ratio >= 4.5,
        `${skin.id} WCAG AA contrast failed for ink (${skin.ink}) on ${bgKey} (${skin[bgKey]}): ${ratio.toFixed(2)}`
      )
    }
  }
})

test('all IP skins have landscape WebP + thumb assets on disk within size budget', async () => {
  const { stat } = await import('node:fs/promises')
  const { SKIN_LIST } = await import('./skins-meta.js')
  const ipSkins = SKIN_LIST.filter((s) => s.group === 'ip')
  assert.equal(ipSkins.length, 10)

  for (const skin of ipSkins) {
    const fullUrl = new URL(`./skins/assets/${skin.backdropFile}`, import.meta.url)
    const thumbUrl = new URL(`./skins/assets/${skin.thumbFile}`, import.meta.url)
    const fullStat = await stat(fullUrl)
    const thumbStat = await stat(thumbUrl)
    assert.ok(fullStat.size > 5_000 && fullStat.size <= 450_000, `${skin.id} full WebP out of budget: ${fullStat.size}B`)
    assert.ok(thumbStat.size > 1_000 && thumbStat.size <= 60_000, `${skin.id} thumb WebP out of budget: ${thumbStat.size}B`)
  }
})

test('i18n locales and settings.ts register appearance skin gallery as first chapter', async () => {
  const requiredKeys = [
    'settings.appearance',
    'settings.appearance.style_group',
    'settings.appearance.ip_group',
    'settings.appearance.active',
    'settings.appearance.light',
    'settings.appearance.dark',
  ]
  for (const locale of ['zh-cn', 'zh-tw', 'en-us']) {
    const raw = await readFile(new URL(`../i18n/langs/${locale}.json`, import.meta.url), 'utf8')
    const json = JSON.parse(raw)
    for (const key of requiredKeys) {
      assert.ok(typeof json[key] === 'string' && json[key].length > 0, `${locale}.json missing ${key}`)
    }
  }
  const settingsSrc = await readFile(new URL('../../view-main/src/views/Setting/AppSetting/settings.ts', import.meta.url), 'utf8')
  const appearanceIdx = settingsSrc.indexOf("id: 'appearance'")
  const basicIdx = settingsSrc.indexOf("id: 'basic'")
  assert.ok(appearanceIdx !== -1 && basicIdx !== -1 && appearanceIdx < basicIdx, 'appearance must be first settings chapter before basic')
})

test('built web bundle emits all 10 full-size IP backdrop WebPs and not only thumbs', async () => {
  const { SKIN_LIST } = await import('./skins-meta.js')
  const ipSkins = SKIN_LIST.filter((s) => s.group === 'ip')
  const builtFiles = await readdir(new URL('../../../build/public', import.meta.url))
  for (const skin of ipSkins) {
    const hasFull = builtFiles.some((f) => f.startsWith(`${skin.id}-`) && f.endsWith('.webp') && !f.includes('.thumb'))
    const hasThumb = builtFiles.some((f) => f.startsWith(`${skin.id}.thumb-`) && f.endsWith('.webp'))
    assert.ok(hasFull, `Missing full IP backdrop WebP in build/public for ${skin.id}`)
    assert.ok(hasThumb, `Missing IP thumb WebP in build/public for ${skin.id}`)
  }
})

test('all 16 skins satisfy WCAG AA >= 4.5 for accentInk on accent', async () => {
  const { SKIN_DEFINITIONS } = await import('./skins/definitions.mjs')
  for (const skin of SKIN_DEFINITIONS) {
    const ratio = contrastRatio(skin.accentInk, skin.accent)
    assert.ok(
      ratio >= 4.5,
      `${skin.id} WCAG AA contrast failed for accentInk (${skin.accentInk}) on accent (${skin.accent}): ${ratio.toFixed(2)}`
    )
  }
})

test('dark-skin contrast and desktop transparent clipping regression checks pass across view-main & view-lyric', async () => {
  const ambientWall = await readFile(
    new URL('../../view-main/src/components/layout/PlayDetail/AmbientCommentWall.svelte', import.meta.url),
    'utf8'
  )
  assert.ok(!ambientWall.includes('rgba(250, 246, 237'), 'AmbientCommentWall must not hardcode light cream rgba(250, 246, 237, ...)')

  for (const rel of [
    '../../view-lyric/src/views/classicLyric/Header/Header.svelte',
    '../../view-lyric/src/views/multiLineLyric/Header/Header.svelte',
  ]) {
    const hdr = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(!hdr.includes('rgba(50, 45, 41'), `${rel} must use semantic surface tokens instead of hardcoded charcoal`)
  }
  for (const rel of [
    '../../view-lyric/src/views/classicLyric/Header/ControlBtns.svelte',
    '../../view-lyric/src/views/multiLineLyric/Header/ControlBtns.svelte',
  ]) {
    const btns = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(btns.includes('color: var(--journal-ink)'), `${rel} idle buttons should use --journal-ink`)
  }

  for (const rel of [
    '../../view-main/src/views/Discover/RoamRadio.svelte',
    '../../view-main/src/views/Discover/index.svelte',
    '../../view-main/src/views/Online/Songlist/list/ListItem.svelte',
    '../../view-main/src/views/Online/TopSongs/list/ListItem.svelte',
  ]) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(!src.includes('color: #fff;'), `${rel} must use var(--journal-accent-ink) instead of hardcoded color: #fff`)
  }

  const roamSrc = await readFile(new URL('../../view-main/src/views/Discover/RoamRadio.svelte', import.meta.url), 'utf8')
  assert.ok(!roamSrc.includes('rgba(136, 52, 73'), 'RoamRadio must not hardcode burgundy rgba(136, 52, 73, ...)')
  assert.ok(!roamSrc.includes('rgba(50, 45, 41'), 'RoamRadio must not hardcode rgba(50, 45, 41, ...)')

  const musicItem = await readFile(
    new URL('../../view-main/src/components/common/MusicList/List/ListItem.svelte', import.meta.url),
    'utf8'
  )
  assert.ok(!musicItem.includes('rgba(50, 45, 41, 0.72)'), 'MusicList ListItem overlay must not pair --journal-accent-ink with hardcoded dark charcoal')

  const playlistItem = await readFile(
    new URL('../../view-main/src/components/common/PlaylistBtn/ListItem.svelte', import.meta.url),
    'utf8'
  )
  assert.ok(!playlistItem.includes('rgba(136, 52, 73, 0.72)'), 'PlaylistBtn ListItem play-icon must use --journal-accent mix')

  const appSvelte = await readFile(new URL('../../view-main/src/App.svelte', import.meta.url), 'utf8')
  assert.ok(
    appSvelte.includes('.skin-backdrop {\n    position: absolute;'),
    'App.svelte .skin-backdrop must use position: absolute inside #root so Electron transparent corners clip cleanly'
  )

  const playDetailSvelte = await readFile(
    new URL('../../view-main/src/components/layout/PlayDetail/index.svelte', import.meta.url),
    'utf8'
  )
  assert.ok(
    !playDetailSvelte.includes(':not(.play-detail-backdrop)'),
    'PlayDetail/index.svelte must not override direct children position/z-index (would collapse AmbientCommentWall to height 0)'
  )
})

test('all 10 IP skins provide all 6 transparent WebP nav icons on disk and in built web bundle', async () => {
  const { stat } = await import('node:fs/promises')
  const iconReadySkins = [
    'ip_spongebob',
    'ip_doraemon',
    'ip_hok',
    'ip_fanren',
    'ip_ghibli_summer',
    'ip_pokemon',
    'ip_star_rail',
    'ip_one_piece',
    'ip_genshin',
    'ip_hearthstone',
  ]
  const navKeys = ['discover', 'charts', 'songlists', 'favorites', 'history', 'downloads']

  let expectedEmittedCount = 0
  for (const skinId of iconReadySkins) {
    for (const key of navKeys) {
      const fileUrl = new URL(`./skins/assets/nav/${skinId}/${key}.webp`, import.meta.url)
      const info = await stat(fileUrl)
      assert.ok(info.size > 1_000 && info.size <= 40_000, `${skinId} nav icon ${key}.webp out of budget: ${info.size}B`)
      // Vite emits files >= 4096B into build/public and inlines smaller icons as data URIs
      if (info.size >= 4_096) expectedEmittedCount += 1
    }
  }

  const builtFiles = await readdir(new URL('../../../build/public', import.meta.url))
  const emittedNavWebps = builtFiles.filter((f) =>
    navKeys.some((key) => f.startsWith(`${key}-`) && f.endsWith('.webp'))
  )
  assert.ok(
    emittedNavWebps.length >= expectedEmittedCount,
    `Expected at least ${expectedEmittedCount} emitted nav icon WebPs in build/public, found ${emittedNavWebps.length}`
  )

  const builtJsFiles = builtFiles.filter((f) => f.endsWith('.js'))
  let combinedJs = ''
  for (const jsFile of builtJsFiles) {
    combinedJs += await readFile(new URL(`../../../build/public/${jsFile}`, import.meta.url), 'utf8')
  }
  for (const skinId of iconReadySkins) {
    for (const key of navKeys) {
      assert.ok(
        combinedJs.includes(`assets/nav/${skinId}/${key}.webp`),
        `Built web bundle missing nav icon glob mapping for ${skinId}/${key}.webp`
      )
    }
  }
})

test('web view-main is permanently fullscreen and passwordless with no top-right control buttons', async () => {
  const { access } = await import('node:fs/promises')
  const removedPaths = [
    '../../view-main/src/components/layout/Header/ControlBtnsWeb.svelte',
    '../../view-main/src/shared/browser/widnow.svelte.ts',
    '../../view-main/src/views/Login/index.svelte',
    '../../view-main/src/assets/svgs/logout.svg',
    '../../view-main/src/assets/svgs/window-maximize.svg',
    '../../view-main/src/assets/svgs/window-restore.svg',
  ]
  for (const rel of removedPaths) {
    await assert.rejects(access(new URL(rel, import.meta.url)), `${rel} should be removed`)
  }

  const headerSrc = await readFile(new URL('../../view-main/src/components/layout/Header/index.svelte', import.meta.url), 'utf8')
  assert.ok(!headerSrc.includes('windowDarg'), 'Header/index.svelte must not attach windowDarg')
  assert.ok(headerSrc.includes('import.meta.env.VITE_IS_DESKTOP'), 'Header/index.svelte should guard right controls to desktop')

  const ctrlBtnsSrc = await readFile(new URL('../../view-main/src/components/layout/Header/ControlBtns.svelte', import.meta.url), 'utf8')
  assert.ok(!ctrlBtnsSrc.includes('ControlBtnsWeb'), 'ControlBtns.svelte must not render ControlBtnsWeb')

  const playDetailHeader = await readFile(new URL('../../view-main/src/components/layout/PlayDetail/Header.svelte', import.meta.url), 'utf8')
  assert.ok(!playDetailHeader.includes('setMaximized'), 'PlayDetail/Header.svelte must not render web maximize toggle')
  assert.ok(!playDetailHeader.includes('windowDarg'), 'PlayDetail/Header.svelte must not attach windowDarg')

  const appSrc = await readFile(new URL('../../view-main/src/App.svelte', import.meta.url), 'utf8')
  assert.ok(!appSrc.includes('Login'), 'App.svelte must not mount Login view')
  assert.ok(!appSrc.includes('useShowLogin'), 'App.svelte must not use useShowLogin')

  const webBootstrap = await readFile(new URL('../../view-main/build-config/web.js', import.meta.url), 'utf8')
  assert.ok(
    webBootstrap.includes("classList.add('web', 'fullscreen')"),
    'build-config/web.js must apply fullscreen class on initial load'
  )

  const stateSrc = await readFile(new URL('../../view-main/src/modules/app/store/state.ts', import.meta.url), 'utf8')
  assert.ok(
    stateSrc.includes('isFullscreen: Boolean(import.meta.env.VITE_IS_WEB)'),
    'appState.isFullscreen must default to true on Web'
  )
})

test('local music and WebDAV subsystems are cleanly removed across shared, web-server, desktop, and view-main', async () => {
  const { access } = await import('node:fs/promises')
  const removedPaths = [
    '../nodejs/webdav-client',
    '../nodejs/strm.ts',
    '../nodejs/music-metadata.ts',
    '../nodejs/music.ts',
    '../nodejs/watcher.ts',
    '../app/modules/worker/extensionService/internalExtension/extensions/webdav',
    '../app/modules/musicList/localListProvider.ts',
    '../app/modules/extension/remoteListProvider.ts',
    '../../web-server/src/app/modules/music/local.ts',
    '../../desktop/src/modules/music/local.ts',
    '../../view-main/src/components/apis/listEditModal/LocalListForm.svelte',
    '../../view-main/src/components/apis/listEditModal/remoteListForm',
  ]
  for (const rel of removedPaths) {
    await assert.rejects(access(new URL(rel, import.meta.url)), `${rel} should be removed`)
  }

  const extIndex = await readFile(
    new URL('../app/modules/worker/extensionService/internalExtension/extensions/index.ts', import.meta.url),
    'utf8'
  )
  assert.ok(!extIndex.includes('webdav'), 'internal extensions index must not register webdav')

  const logsView = await readFile(
    new URL('../../view-main/src/views/Setting/Logs/useAppLog.svelte.ts', import.meta.url),
    'utf8'
  )
  assert.ok(!logsView.includes('WebdavSync'), 'Logs view must not show WebdavSync tab')

  const listTypeSelect = await readFile(
    new URL('../../view-main/src/components/apis/listEditModal/ListTypeSelect.svelte', import.meta.url),
    'utf8'
  )
  assert.ok(!listTypeSelect.includes("'local'") && !listTypeSelect.includes("'remote'"), 'ListTypeSelect must exclude local and remote')
})
