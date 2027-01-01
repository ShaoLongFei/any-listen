import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const readRel = (rel) => readFile(new URL(rel, import.meta.url), 'utf8')

test('CoverDetailToggle renders 48x48 cover button with hover/focus directional overlay', async () => {
  const src = await readRel('../../common/CoverDetailToggle.svelte')
  assert.ok(src.includes('width: 48px'), 'CoverDetailToggle must use fixed 48px width')
  assert.ok(src.includes('height: 48px'), 'CoverDetailToggle must use fixed 48px height')
  assert.ok(src.includes('type="button"'), 'CoverDetailToggle must render an explicit button')
  assert.ok(src.includes("direction: 'up' | 'down'"), 'CoverDetailToggle must accept up/down direction prop')
  assert.ok(src.includes('var(--journal-overlay-scrim)'), 'Hover overlay must use --journal-overlay-scrim token')
  assert.ok(src.includes(':hover') && src.includes(':focus-visible'), 'Overlay must appear on both hover and focus-visible')
  assert.ok(src.includes('aria-hidden="true"'), 'Decorative directional chevron must be aria-hidden')
  assert.ok(src.includes('prefers-reduced-motion: reduce'), 'CoverDetailToggle must respect prefers-reduced-motion')
})

test('PlayBar Pic uses CoverDetailToggle pointing up and preserves context menu', async () => {
  const picSrc = await readRel('../PlayBar/components/Pic.svelte')
  assert.ok(picSrc.includes('CoverDetailToggle'), 'PlayBar Pic must delegate to CoverDetailToggle')
  assert.ok(picSrc.includes('direction="up"'), 'PlayBar Pic must show upward arrow on hover')
  assert.ok(picSrc.includes('setShowPlayDetail(true)'), 'PlayBar Pic click must open PlayDetail')
  assert.ok(picSrc.includes('scrollListTo'), 'PlayBar Pic must preserve right-click scrollListTo')
})

test('PlayDetail Footer places downward CoverDetailToggle at full-width bottom-left aligned with PlayBar', async () => {
  const footerSrc = await readRel('./Footer/index.svelte')
  assert.ok(footerSrc.includes('CoverDetailToggle'), 'PlayDetail Footer must mount CoverDetailToggle')
  assert.ok(footerSrc.includes('direction="down"'), 'PlayDetail Footer cover must show downward arrow on hover')
  assert.ok(footerSrc.includes('setShowPlayDetail(false)'), 'PlayDetail Footer cover click must collapse PlayDetail')
  assert.ok(footerSrc.includes("play_detail.hide_tip"), 'PlayDetail Footer cover must use localized hide_tip aria-label')
  assert.ok(!footerSrc.includes('max-width: 1280px'), 'PlayDetail Footer must be full-width so cover aligns with PlayBar')
  assert.ok(
    footerSrc.includes('clamp(12px, 2.2vw, 28px)'),
    'PlayDetail Footer must match PlayBar horizontal padding clamp(12px, 2.2vw, 28px)'
  )
  assert.ok(footerSrc.includes('17.5px'), 'PlayDetail Footer must match PlayBar 17.5px cover bottom offset')
  const coverIdx = footerSrc.indexOf('<CoverDetailToggle')
  const leftBtnsIdx = footerSrc.indexOf('<LeftControlBtns')
  assert.ok(coverIdx !== -1 && leftBtnsIdx !== -1 && coverIdx < leftBtnsIdx, 'CoverDetailToggle must precede LeftControlBtns')
})

test('PlayDetail Header removes top-right hide button while keeping desktop fullscreen exit', async () => {
  const headerSrc = await readRel('./Header.svelte')
  assert.ok(!headerSrc.includes('hide-btn'), 'PlayDetail Header must not render .hide-btn')
  assert.ok(!headerSrc.includes('icon-window-hide'), 'PlayDetail Header must not reference icon-window-hide')
  assert.ok(!headerSrc.includes('setShowPlayDetail'), 'PlayDetail Header must not import or call setShowPlayDetail')
  assert.ok(headerSrc.includes('VITE_IS_DESKTOP'), 'PlayDetail Header must keep desktop fullscreen exit guard')
  assert.ok(headerSrc.includes('fullscreen_exit'), 'PlayDetail Header must preserve desktop fullscreen_exit button')
})

test('PlayBar and PlayDetail remove mobile-only adaptations while keeping accessibility media queries', async () => {
  const playBarIndex = await readRel('../PlayBar/index.svelte')
  assert.ok(!playBarIndex.includes('compact'), 'PlayBar/index.svelte must not pass mobile compact prop')
  assert.ok(!playBarIndex.includes('innerWidth'), 'PlayBar/index.svelte must not watch window.innerWidth for mobile')

  const centerBar = await readRel('../PlayBar/CenterBar.svelte')
  assert.ok(!centerBar.includes('.compact'), 'PlayBar/CenterBar.svelte must not keep mobile .compact rules')

  const filesWithoutMobileBreakpoints = [
    '../PlayBar/components/Container.svelte',
    '../PlayBar/components/Pic.svelte',
    '../PlayBar/components/PlayBtns.svelte',
    './Footer/index.svelte',
    './Footer/PlayBtns.svelte',
    './Main.svelte',
    './LeftInfo/index.svelte',
    './LeftInfo/CoverSquare.svelte',
    './LeftInfo/CoverCD.svelte',
    './LeftInfo/FeaturedComments.svelte',
  ]

  for (const rel of filesWithoutMobileBreakpoints) {
    const src = await readRel(rel)
    assert.ok(
      !/@media\s*\(\s*max-width:\s*(650|720|768)px\s*\)/.test(src),
      `${rel} must not contain mobile max-width media queries`
    )
    assert.ok(!src.includes('safe-area-inset-bottom'), `${rel} must not contain mobile safe-area-inset-bottom`)
  }

  const playBarBtns = await readRel('../PlayBar/components/PlayBtns.svelte')
  assert.ok(playBarBtns.includes('forced-colors: active'), 'PlayBar PlayBtns must preserve forced-colors accessibility rule')

  const coverSquare = await readRel('./LeftInfo/CoverSquare.svelte')
  assert.ok(coverSquare.includes('prefers-reduced-motion: reduce'), 'CoverSquare must preserve prefers-reduced-motion rule')

  const coverCD = await readRel('./LeftInfo/CoverCD.svelte')
  assert.ok(coverCD.includes('prefers-reduced-motion: reduce'), 'CoverCD must preserve prefers-reduced-motion rule')
})
