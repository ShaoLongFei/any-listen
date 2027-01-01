import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { BAR_TIP_SCOPE, TIP_SCOPE_ATTR, resolveTipInfo } from './tipTarget.ts'

const makeEl = ({
  tagName = 'DIV',
  attrs = {},
  textContent = '',
  parentElement = null,
} = {}) => ({
  nodeType: 1,
  tagName,
  textContent,
  parentElement,
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null
  },
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(attrs, name) && attrs[name] !== null
  },
})

test('resolveTipInfo ignores all non-bottom-bar elements including landmarks, dialogs, links, and page buttons', () => {
  const playDetailDialog = makeEl({
    tagName: 'DIV',
    attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '播放详情页' },
  })
  const lyricLine = makeEl({
    tagName: 'P',
    textContent: '歌词内容',
    parentElement: playDetailDialog,
  })
  assert.equal(resolveTipInfo(lyricLine), null)
  assert.equal(resolveTipInfo(playDetailDialog), null)

  const roamSection = makeEl({
    tagName: 'SECTION',
    attrs: { 'aria-label': '私人漫游电台' },
  })
  const roamNextBtn = makeEl({
    tagName: 'BUTTON',
    attrs: { 'aria-label': '下一首' },
    parentElement: roamSection,
  })
  assert.equal(resolveTipInfo(roamSection), null)
  assert.equal(resolveTipInfo(roamNextBtn), null)

  const chartLink = makeEl({
    tagName: 'A',
    attrs: { href: '/charts/1', 'aria-label': '飙升榜' },
  })
  assert.equal(resolveTipInfo(chartLink), null)

  const slider = makeEl({
    tagName: 'DIV',
    attrs: { role: 'slider', 'aria-label': '播放进度条' },
  })
  assert.equal(resolveTipInfo(slider), null)
})

test('resolveTipInfo shows tooltips only for icon buttons inside data-tip-scope="bar"', () => {
  const barScope = makeEl({
    tagName: 'DIV',
    attrs: { [TIP_SCOPE_ATTR]: BAR_TIP_SCOPE },
  })
  const iconButton = makeEl({
    tagName: 'BUTTON',
    attrs: { 'aria-label': '歌词选项', 'data-click-hide': '' },
    textContent: 'Aa',
    parentElement: barScope,
  })
  const spanChild = makeEl({
    tagName: 'SPAN',
    textContent: 'Aa',
    parentElement: iconButton,
  })
  assert.deepEqual(resolveTipInfo(spanChild), {
    text: '歌词选项',
    clickHide: true,
    el: iconButton,
  })

  const redundantBtn = makeEl({
    tagName: 'BUTTON',
    attrs: { 'aria-label': '下载' },
    textContent: '下载',
    parentElement: barScope,
  })
  assert.equal(resolveTipInfo(redundantBtn), null)

  const ignoredBtn = makeEl({
    tagName: 'BUTTON',
    attrs: { 'aria-label': '播放详情页', 'data-ignore-tip': '' },
    parentElement: barScope,
  })
  assert.equal(resolveTipInfo(ignoredBtn), null)
})

test('bottom bar icon containers opt into data-tip-scope="bar" while covers and PlayInfo opt out', async () => {
  const globalSrc = await readFile(new URL('./global.ts', import.meta.url), 'utf8')
  assert.ok(globalSrc.includes('resolveTipInfo'), 'global.ts must delegate target resolution to resolveTipInfo')

  const scopedBarFiles = [
    '../../layout/PlayBar/components/PlayBtns.svelte',
    '../../layout/PlayBar/components/ControlBtns.svelte',
    '../../layout/PlayDetail/Footer/LeftControlBtns.svelte',
    '../../layout/PlayDetail/Footer/PlayBtns.svelte',
    '../../layout/PlayDetail/Footer/RightControlBtns.svelte',
  ]
  for (const rel of scopedBarFiles) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8')
    assert.ok(src.includes('data-tip-scope="bar"'), `${rel} must opt into data-tip-scope="bar"`)
  }

  const coverSrc = await readFile(new URL('../../common/CoverDetailToggle.svelte', import.meta.url), 'utf8')
  assert.ok(coverSrc.includes('data-ignore-tip'), 'CoverDetailToggle must opt out of global hover tooltip')

  const playInfoSrc = await readFile(new URL('../../layout/PlayBar/components/PlayInfo.svelte', import.meta.url), 'utf8')
  assert.ok(playInfoSrc.includes('data-ignore-tip'), 'PlayBar PlayInfo must opt out of global hover tooltip')
})
