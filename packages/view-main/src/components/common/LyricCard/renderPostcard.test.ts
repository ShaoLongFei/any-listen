import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPostcardCoverUrls, renderLyricPostcardCanvas } from './renderPostcard'

const fakeBuildUrl = (url: string, enableProxy: boolean, _host: string) => {
  if (!enableProxy) return url
  if (!/^https?:\/\//i.test(url)) return url
  return `https://app.example.com/api/p_url/${encodeURIComponent(url)}`
}

const createFakeCanvas = () => {
  const drawCalls: Array<{ method: string; args: unknown[] }> = []
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    measureText: (text: string) => ({ width: text.length * 16 }),
    scale: (...args: unknown[]) => drawCalls.push({ method: 'scale', args }),
    fillRect: (...args: unknown[]) => drawCalls.push({ method: 'fillRect', args }),
    strokeRect: (...args: unknown[]) => drawCalls.push({ method: 'strokeRect', args }),
    save: () => drawCalls.push({ method: 'save', args: [] }),
    restore: () => drawCalls.push({ method: 'restore', args: [] }),
    translate: (...args: unknown[]) => drawCalls.push({ method: 'translate', args }),
    beginPath: () => drawCalls.push({ method: 'beginPath', args: [] }),
    moveTo: (...args: unknown[]) => drawCalls.push({ method: 'moveTo', args }),
    lineTo: (...args: unknown[]) => drawCalls.push({ method: 'lineTo', args }),
    bezierCurveTo: (...args: unknown[]) => drawCalls.push({ method: 'bezierCurveTo', args }),
    stroke: () => drawCalls.push({ method: 'stroke', args: [] }),
    fill: () => drawCalls.push({ method: 'fill', args: [] }),
    roundRect: (...args: unknown[]) => drawCalls.push({ method: 'roundRect', args }),
    clip: () => drawCalls.push({ method: 'clip', args: [] }),
    drawImage: (...args: unknown[]) => drawCalls.push({ method: 'drawImage', args }),
    fillText: (...args: unknown[]) => drawCalls.push({ method: 'fillText', args }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  }

  let width = 0
  let height = 0
  const sizeWrites: Array<{ width: number; height: number }> = []
  const canvas = {
    get width() {
      return width
    },
    set width(v: number) {
      width = v
      sizeWrites.push({ width, height })
    },
    get height() {
      return height
    },
    set height(v: number) {
      height = v
      sizeWrites.push({ width, height })
    },
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement

  return { canvas, drawCalls, sizeWrites }
}

test('buildPostcardCoverUrls prioritizes same-origin proxy on Web for CORS-safe canvas export', () => {
  const webUrls = buildPostcardCoverUrls('https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg', {
    proxyServerHost: 'https://app.example.com',
    isWeb: true,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'https:',
  })

  assert.ok(webUrls.length >= 1)
  assert.ok(webUrls[0].startsWith('https://app.example.com/api/p_url/'))
  assert.ok(webUrls.length <= 4)

  const desktopUrls = buildPostcardCoverUrls('https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg', {
    proxyServerHost: 'http://127.0.0.1:19500',
    isWeb: false,
    buildUrlFn: fakeBuildUrl,
    pageProtocol: 'file:',
  })

  assert.equal(desktopUrls[0], 'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg')
})

test('renderLyricPostcardCanvas aborts stale render without mutating canvas or overwriting newer render', async () => {
  const { canvas, drawCalls, sizeWrites } = createFakeCanvas()
  let resolveSlowCover!: (img: HTMLImageElement | null) => void
  const slowCoverPromise = new Promise<HTMLImageElement | null>((resolve) => {
    resolveSlowCover = resolve
  })

  const controller1 = new AbortController()
  const render1 = renderLyricPostcardCanvas(canvas, {
    lines: ['Stale lyric line'],
    title: 'Old Song',
    picCandidates: ['https://app.example.com/api/p_url/old.jpg'],
    themeId: 'paper',
    signal: controller1.signal,
    loadImage: () => slowCoverPromise,
  })

  // Abort render 1 while its cover is still loading, then execute render 2 to completion
  controller1.abort()
  const fakeImg = { tag: 'new-cover' } as unknown as HTMLImageElement
  const rendered2 = await renderLyricPostcardCanvas(canvas, {
    lines: ['Fresh lyric line'],
    title: 'New Song',
    picCandidates: ['https://app.example.com/api/p_url/fail.jpg', 'https://app.example.com/api/p_url/ok.jpg'],
    themeId: 'ink',
    loadImage: async (src) => (src.endsWith('ok.jpg') ? fakeImg : null),
  })
  assert.equal(rendered2, true)
  const drawCountAfterRender2 = drawCalls.length
  const sizeWritesAfterRender2 = sizeWrites.length

  // Resolving render 1's cover after abort must NOT draw anything or touch canvas dimensions
  resolveSlowCover({ tag: 'stale-cover' } as unknown as HTMLImageElement)
  const rendered1 = await render1
  assert.equal(rendered1, false)
  assert.equal(drawCalls.length, drawCountAfterRender2)
  assert.equal(sizeWrites.length, sizeWritesAfterRender2)

  // Verify render 2 fell back to the second cover candidate and drew it
  const drawImageCalls = drawCalls.filter((c) => c.method === 'drawImage')
  assert.equal(drawImageCalls.length, 1)
  assert.equal(drawImageCalls[0].args[0], fakeImg)
  assert.ok(drawCalls.some((c) => c.method === 'fillText' && c.args[0] === 'New Song'))
  assert.ok(!drawCalls.some((c) => c.method === 'fillText' && c.args[0] === 'Old Song'))
})
