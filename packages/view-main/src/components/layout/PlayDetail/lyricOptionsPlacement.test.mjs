import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const readRel = (rel) => readFile(new URL(rel, import.meta.url), 'utf8')

test('LyricPlayer removes top-right Aa button while preserving right-click LyricMenu', async () => {
  const src = await readRel('./RightLyric/LyricPlayer.svelte')
  assert.ok(!src.includes('lyric-options-btn'), 'LyricPlayer must not render or style .lyric-options-btn')
  assert.ok(!src.includes('>Aa<') && !src.includes('\n    Aa\n'), 'LyricPlayer must not render top-right Aa trigger')
  assert.ok(src.includes('import LyricMenu from'), 'LyricPlayer must keep LyricMenu import for context menu')
  assert.ok(src.includes('oncontextmenu='), 'LyricPlayer must preserve lyric right-click menu')
  assert.ok(src.includes('lyricMenu?.show(event.pageX, event.pageY)'), 'LyricPlayer right-click must open LyricMenu')
})

test('PlayDetail footer places Aa LyricOptionsBtn at the left of RightControlBtns', async () => {
  const rightBtns = await readRel('./Footer/RightControlBtns.svelte')
  const order = [
    '<LyricOptionsBtn />',
    '<PlayerMusicHeartBtn />',
    '<PlaylistBtn />',
    '<VolumeBtn />',
    '<TogglePlayModeBtn />',
  ]
  let prevIndex = -1
  for (const token of order) {
    const idx = rightBtns.indexOf(token)
    assert.ok(idx > prevIndex, `Expected ${token} in RightControlBtns in order`)
    prevIndex = idx
  }

  const optionsBtn = await readRel('./Footer/LyricOptionsBtn.svelte')
  assert.ok(optionsBtn.includes('<PopupBtn'), 'LyricOptionsBtn must use PopupBtn to match footer popups')
  assert.ok(optionsBtn.includes("play_detail.lyric_options"), 'LyricOptionsBtn must use localized aria-label')
  assert.ok(optionsBtn.includes('>Aa<'), 'LyricOptionsBtn must display Aa trigger label')
  assert.ok(optionsBtn.includes('<LyricOptionsPanel inPopup />'), 'LyricOptionsBtn must mount shared LyricOptionsPanel')
})

test('LyricMenu and footer share LyricOptionsPanel with explicit button semantics', async () => {
  const menuSrc = await readRel('./RightLyric/LyricMenu.svelte')
  assert.ok(menuSrc.includes('<LyricOptionsPanel />'), 'LyricMenu must render shared LyricOptionsPanel')
  assert.ok(menuSrc.includes('lyric-menu'), 'LyricMenu container must carry .lyric-menu for foreground blocker detection')

  const panelSrc = await readRel('./RightLyric/components/LyricOptionsPanel.svelte')
  assert.ok(panelSrc.includes('<FontSize />'), 'LyricOptionsPanel must render FontSize')
  assert.ok(panelSrc.includes('<LyricOffset />'), 'LyricOptionsPanel must render LyricOffset')
  assert.ok(panelSrc.includes('inPopup'), 'LyricOptionsPanel must support inPopup layout mode')

  for (const rel of ['./RightLyric/components/FontSize.svelte', './RightLyric/components/LyricOffset.svelte']) {
    const src = await readRel(rel)
    const buttonTags = [...src.matchAll(/<button\b[^>]*>/g)]
    assert.ok(buttonTags.length > 0, `${rel} should contain action buttons`)
    for (const [tag] of buttonTags) {
      assert.ok(tag.includes('type="button"'), `${rel} button missing explicit type="button": ${tag}`)
    }
  }
})

test('AmbientCommentWall blocks .popup overlays instead of removed .lyric-options-btn', async () => {
  const wallSrc = await readRel('./AmbientCommentWall.svelte')
  assert.ok(!wallSrc.includes('.lyric-options-btn'), 'AmbientCommentWall must not keep dead .lyric-options-btn selector')
  assert.ok(wallSrc.includes('.popup'), 'AmbientCommentWall must block hovering through footer .popup overlays')
})
