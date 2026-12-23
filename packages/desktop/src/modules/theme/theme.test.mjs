import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveDesktopTheme } from './resolveDesktopTheme.ts'

test('resolveDesktopTheme maps known light/dark skins and falls back on deleted IDs', () => {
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
  assert.equal(fallback.theme.id, 'journal_b1')
  assert.equal(fallback.theme.isDark, false)
  assert.equal(fallback.nativeThemeSource, 'light')
  assert.equal(fallback.backgroundColor, '#faf6ed')
})
