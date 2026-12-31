import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { resolveDesktopTheme } from './resolveDesktopTheme.ts'

test('resolveDesktopTheme maps known light/dark skins and falls back to Koda Aurora Night on deleted IDs', () => {
  const auroraNight = resolveDesktopTheme('koda_aurora_night')
  assert.equal(auroraNight.theme.id, 'koda_aurora_night')
  assert.equal(auroraNight.theme.isDark, true)
  assert.equal(auroraNight.nativeThemeSource, 'dark')
  assert.equal(auroraNight.backgroundColor, '#110e1c')

  const auroraDay = resolveDesktopTheme('koda_aurora')
  assert.equal(auroraDay.theme.id, 'koda_aurora')
  assert.equal(auroraDay.theme.isDark, false)
  assert.equal(auroraDay.nativeThemeSource, 'light')
  assert.equal(auroraDay.backgroundColor, '#faf8fc')

  const b1 = resolveDesktopTheme('journal_b1')
  assert.equal(b1.theme.id, 'journal_b1')
  assert.equal(b1.theme.isDark, false)
  assert.equal(b1.nativeThemeSource, 'light')
  assert.equal(b1.backgroundColor, '#faf6ed')

  const vinyl = resolveDesktopTheme('midnight_vinyl')
  assert.equal(vinyl.theme.id, 'midnight_vinyl')
  assert.equal(vinyl.theme.isDark, true)
  assert.equal(vinyl.nativeThemeSource, 'dark')
  assert.equal(vinyl.backgroundColor, '#121110')

  const fallback = resolveDesktopTheme('deleted_skin_xyz')
  assert.equal(fallback.theme.id, 'koda_aurora_night')
  assert.equal(fallback.theme.isDark, true)
  assert.equal(fallback.nativeThemeSource, 'dark')
  assert.equal(fallback.backgroundColor, '#110e1c')
})

test('Electron main window background fallbacks use DEFAULT_THEME_COLOR instead of stale #faf6ed', () => {
  for (const rel of ['../../renderer/winMain/main.ts', '../../renderer/winMain/init.ts']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.ok(!src.includes('#faf6ed'), `${rel} must not hardcode stale cream #faf6ed fallback`)
    assert.ok(src.includes('DEFAULT_THEME_COLOR'), `${rel} should use DEFAULT_THEME_COLOR fallback`)
  }
})
