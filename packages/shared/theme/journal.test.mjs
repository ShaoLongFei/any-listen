import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { JOURNAL_LEGACY_THEME_COLORS, JOURNAL_THEME_ID, JOURNAL_THEME_SETTING, getJournalThemeSetting } from './journal.js'

const tokensCssUrl = new URL('./journal-tokens.css', import.meta.url)

test('canonical B1 theme object locks appearance to Journal B1', () => {
  assert.equal(JOURNAL_THEME_ID, 'journal_b1')
  assert.equal(JOURNAL_THEME_SETTING.isDark, false)
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-primary'], 'rgb(136 52 73)')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-primary-light-1000'], '#faf6ed')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-content-background'], '#faf6ed')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--color-app-background'], '#f1eadf')
  assert.equal(JOURNAL_LEGACY_THEME_COLORS['--background-image'], 'none')
  assert.deepEqual(getJournalThemeSetting().colors, JOURNAL_LEGACY_THEME_COLORS)
})

test('journal-tokens.css contains B1 palette, accessibility rules and legacy compatibility mapping', async () => {
  const css = await readFile(tokensCssUrl, 'utf8')
  for (const required of [
    '--journal-paper: #faf6ed',
    '--journal-side: #f1eadf',
    '--journal-surface: #fffbf4',
    '--journal-ink: #322d29',
    '--journal-muted: #71645c',
    '--journal-line: #d9cfc1',
    '--journal-accent: #883449',
    '--journal-wash: #eadbd5',
    '--journal-scroll-thumb: #938578',
    '--journal-success: #52684d',
    '--journal-error: #a43e36',
    ':focus-visible',
    '@media (prefers-reduced-motion: reduce)',
    '@media (forced-colors: active)',
    '--color-primary: rgb(136 52 73)',
    '--color-primary-light-1000: #faf6ed',
    '--color-content-background: var(--journal-paper)',
  ]) {
    assert.ok(css.includes(required), `Missing token or rule: ${required}`)
  }
})

test('defaultSetting never activates holiday happy_new_year skin even in January', async () => {
  const origGetMonth = Date.prototype.getMonth
  Date.prototype.getMonth = () => 0 // January
  try {
    const mod = await import(`../common/defaultSetting.ts?janTest=${Date.now()}`)
    assert.equal(mod.default['theme.id'], 'journal_b1')
    assert.notEqual(mod.default['theme.id'], 'happy_new_year')
    assert.equal(mod.default['playDetail.isDynamicBackground'], false)
    assert.equal(mod.default['playDetail.coverStyle'], 'square')
  } finally {
    Date.prototype.getMonth = origGetMonth
  }
})

test('built view-main and view-lyric HTML inline B1 tokens at first frame without dom_style injection', async () => {
  for (const rel of ['../../../build/public/index.html', '../../../build/public/lyric/index.html']) {
    const html = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(html.includes('id="journal-theme-tokens"') || html.includes('id=journal-theme-tokens'), `${rel} missing #journal-theme-tokens`)
    assert.ok(html.includes('--journal-paper:#faf6ed') || html.includes('--journal-paper: #faf6ed'), `${rel} missing B1 paper token`)
    assert.ok(!html.includes('dom_style'), `${rel} should not dynamically inject dom_style theme overrides`)
  }
})
