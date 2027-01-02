import { buildImageAttempts, type BuildImageAttemptsOptions } from '../../base/imageRetry'

export type PostcardThemeId = 'paper' | 'ink' | 'kraft'

export interface PostcardTheme {
  id: PostcardThemeId
  bg: string
  frame: string
  ink: string
  muted: string
  accent: string
  sealBg: string
  sealInk: string
  quoteTint: string
}

export const POSTCARD_THEMES: Record<PostcardThemeId, PostcardTheme> = {
  paper: {
    id: 'paper',
    bg: '#faf6ed',
    frame: '#d9cfc1',
    ink: '#322d29',
    muted: '#71645c',
    accent: '#883449',
    sealBg: '#883449',
    sealInk: '#fffbf4',
    quoteTint: 'rgba(136, 52, 73, 0.14)',
  },
  ink: {
    id: 'ink',
    bg: '#24201d',
    frame: '#433b35',
    ink: '#f4ede1',
    muted: '#a89c91',
    accent: '#d08294',
    sealBg: '#a43e4f',
    sealInk: '#fffbf4',
    quoteTint: 'rgba(208, 130, 148, 0.2)',
  },
  kraft: {
    id: 'kraft',
    bg: '#efe5d3',
    frame: '#c9b89e',
    ink: '#362c24',
    muted: '#6e5e4e',
    accent: '#913c32',
    sealBg: '#913c32',
    sealInk: '#fbf5ea',
    quoteTint: 'rgba(145, 60, 50, 0.16)',
  },
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

export const formatPostcardDate = (date = new Date()): string => {
  const y = date.getFullYear()
  const m = MONTHS[date.getMonth()] ?? 'JAN'
  const d = String(date.getDate()).padStart(2, '0')
  return `${y} · ${m} · ${d}`
}

export const buildExcerptText = (opts: {
  lines: string[]
  title: string
  singer?: string
  album?: string
}): string => {
  const body = opts.lines.map((l) => l.trim()).filter(Boolean).join('\n')
  const meta = [opts.title, opts.singer].filter(Boolean).join(' — ')
  const albumPart = opts.album ? `《${opts.album}》` : ''
  return `${body}\n\n—— ${meta}${albumPart ? ` · ${albumPart}` : ''}`
}

const wrapTextLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
  const result: string[] = []
  const chars = Array.from(text.trim())
  if (!chars.length) return result
  let current = ''
  for (const ch of chars) {
    const next = current + ch
    if (ctx.measureText(next).width > maxWidth && current) {
      result.push(current)
      current = ch
    } else {
      current = next
    }
  }
  if (current) result.push(current)
  return result
}

export interface BuildPostcardCoverUrlsOptions {
  proxyServerHost: string
  isWeb: boolean
  buildUrlFn?: BuildImageAttemptsOptions['buildUrlFn']
  pageProtocol?: string
}

/**
 * Builds ordered canvas-safe cover URL candidates for postcard export.
 * On Web, same-origin proxy URLs are always tried first so `canvas.toDataURL('image/png')`
 * succeeds even for CDNs that omit `Access-Control-Allow-Origin` headers.
 */
export const buildPostcardCoverUrls = (
  pic: string | null | undefined,
  options: BuildPostcardCoverUrlsOptions
): string[] => {
  if (!pic) return []
  const attempts = buildImageAttempts(pic, [], {
    enableProxy: options.isWeb,
    proxyServerHost: options.proxyServerHost,
    isWeb: options.isWeb,
    buildUrlFn: options.buildUrlFn,
    pageProtocol: options.pageProtocol,
  })
  return attempts
    .filter((attempt) => attempt.delayMs === 0)
    .map((attempt) => attempt.url)
    .slice(0, 4)
}

const loadSingleCoverImage = (src: string, signal?: AbortSignal): Promise<HTMLImageElement | null> => {
  if (!src || signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (!result) {
        img.onload = null
        img.onerror = null
        img.src = ''
      }
      resolve(result)
    }
    const onAbort = () => finish(null)
    const timer = setTimeout(() => finish(null), 2500)
    signal?.addEventListener('abort', onAbort, { once: true })

    img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    img.onload = () => finish(img)
    img.onerror = () => finish(null)
    img.src = src
  })
}

const loadCoverImageFromCandidates = async (
  candidates: readonly string[],
  signal?: AbortSignal,
  loadImage: (src: string, signal?: AbortSignal) => Promise<HTMLImageElement | null> = loadSingleCoverImage
): Promise<HTMLImageElement | null> => {
  for (const candidate of candidates) {
    if (signal?.aborted) return null
    const img = await loadImage(candidate, signal)
    if (signal?.aborted) return null
    if (img) return img
  }
  return null
}

export interface RenderPostcardParams {
  lines: string[]
  title: string
  singer?: string
  album?: string
  pic?: string
  /** Optional pre-resolved cover candidate URLs (e.g. proxy-first on Web). */
  picCandidates?: readonly string[]
  themeId: PostcardThemeId
  date?: Date
  /** Optional AbortSignal to cancel in-flight cover fetches and prevent stale canvas draws. */
  signal?: AbortSignal
  /** Optional cancellation predicate checked right before painting onto the canvas. */
  isCancelled?: () => boolean
  /** Optional image loader override for unit tests. */
  loadImage?: (src: string, signal?: AbortSignal) => Promise<HTMLImageElement | null>
}

export const renderLyricPostcardCanvas = async (
  canvas: HTMLCanvasElement,
  params: RenderPostcardParams
): Promise<boolean> => {
  const cancelled = () => Boolean(params.signal?.aborted || params.isCancelled?.())
  if (cancelled()) return false

  const candidates =
    params.picCandidates && params.picCandidates.length > 0
      ? params.picCandidates
      : params.pic
        ? [params.pic]
        : []

  // Resolve cover image BEFORE mutating canvas dimensions or drawing so a cancelled/stale render
  // never leaves partial output or paints over a newer render.
  const coverImg = await loadCoverImageFromCandidates(candidates, params.signal, params.loadImage)
  if (cancelled()) return false

  const theme = POSTCARD_THEMES[params.themeId] ?? POSTCARD_THEMES.paper
  const width = 840
  const padX = 74
  const contentWidth = width - padX * 2
  const serifFont = 'Georgia, "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", serif'
  const sansFont = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", sans-serif'

  const measureCtx = canvas.getContext('2d')
  if (!measureCtx) return false
  measureCtx.font = `500 34px ${serifFont}`

  const cleanLines = params.lines.map((l) => l.trim()).filter(Boolean)
  const wrappedBlocks: string[][] = (cleanLines.length ? cleanLines : ['此刻安静听歌。']).map((line) =>
    wrapTextLines(measureCtx, line, contentWidth)
  )
  const totalWrappedCount = wrappedBlocks.reduce((acc, b) => acc + b.length, 0)
  const verseHeight = totalWrappedCount * 58 + Math.max(0, wrappedBlocks.length - 1) * 18
  const height = Math.max(920, Math.min(1380, 480 + verseHeight))

  const dpr = 2
  canvas.width = width * dpr
  canvas.height = height * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  ctx.scale(dpr, dpr)

  // Background paper fill
  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, width, height)

  // Subtle paper fiber speckles
  ctx.save()
  ctx.fillStyle = params.themeId === 'ink' ? 'rgba(255,255,255,0.025)' : 'rgba(50,45,41,0.022)'
  for (let i = 0; i < 420; i++) {
    const sx = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1
    const sy = ((Math.sin(i * 78.233 + 1.7) * 43758.5453) % 1 + 1) % 1
    ctx.fillRect(sx * width, sy * height, 1.5, 1.5)
  }
  ctx.restore()

  // Outer & inner hairline editorial frame
  ctx.strokeStyle = theme.frame
  ctx.lineWidth = 1.2
  ctx.strokeRect(28, 28, width - 56, height - 56)
  ctx.globalAlpha = 0.55
  ctx.strokeRect(36, 36, width - 72, height - 72)
  ctx.globalAlpha = 1

  // Top masthead with W1 dual-phase wave mark + Koda wordmark
  ctx.save()
  ctx.translate(padX, 66)
  ctx.scale(0.22, 0.22)
  ctx.lineCap = 'round'
  ctx.strokeStyle = theme.accent
  ctx.globalAlpha = 0.36
  ctx.lineWidth = 14
  ctx.beginPath()
  ctx.moveTo(14, 66)
  ctx.bezierCurveTo(29, 94, 46, 94, 60, 60)
  ctx.bezierCurveTo(74, 26, 91, 26, 106, 54)
  ctx.stroke()
  const waveGrad = ctx.createLinearGradient(14, 22, 106, 96)
  waveGrad.addColorStop(0, '#FF7882')
  waveGrad.addColorStop(0.48, '#E13279')
  waveGrad.addColorStop(1, '#5B34E8')
  ctx.strokeStyle = waveGrad
  ctx.globalAlpha = 1
  ctx.lineWidth = 16
  ctx.beginPath()
  ctx.moveTo(14, 56)
  ctx.bezierCurveTo(29, 20, 46, 20, 60, 60)
  ctx.bezierCurveTo(74, 98, 91, 98, 106, 62)
  ctx.stroke()
  ctx.restore()

  ctx.fillStyle = theme.muted
  ctx.font = `600 18px ${serifFont}`
  ctx.fillText('Koda', padX + 34, 86)

  const dateText = formatPostcardDate(params.date)
  ctx.font = `500 15px ${sansFont}`
  const dateWidth = ctx.measureText(dateText).width
  ctx.fillText(dateText, width - padX - dateWidth, 85)

  ctx.strokeStyle = theme.frame
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padX, 108)
  ctx.lineTo(width - padX, 108)
  ctx.stroke()

  // Large ornamental opening quote
  ctx.fillStyle = theme.quoteTint
  ctx.font = `700 108px ${serifFont}`
  ctx.fillText('“', padX - 8, 224)

  // Lyric verses
  ctx.fillStyle = theme.ink
  ctx.font = `500 34px ${serifFont}`
  let cursorY = 236
  for (const block of wrappedBlocks) {
    for (const line of block) {
      ctx.fillText(line, padX, cursorY)
      cursorY += 58
    }
    cursorY += 18
  }

  // Footer divider
  const footerTop = height - 216
  ctx.strokeStyle = theme.frame
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(padX, footerTop)
  ctx.lineTo(width - padX, footerTop)
  ctx.stroke()

  // Cover thumbnail + song metadata
  let textStartX = padX
  if (coverImg) {
    const coverSize = 96
    const coverY = footerTop + 34
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(padX, coverY, coverSize, coverSize, 6)
    ctx.clip()
    ctx.drawImage(coverImg, padX, coverY, coverSize, coverSize)
    ctx.restore()
    ctx.strokeStyle = theme.frame
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(padX, coverY, coverSize, coverSize, 6)
    ctx.stroke()
    textStartX = padX + coverSize + 24
  }

  const maxMetaWidth = width - padX - 82 - textStartX
  ctx.fillStyle = theme.ink
  ctx.font = `700 26px ${serifFont}`
  const titleLines = wrapTextLines(ctx, params.title || 'Koda', maxMetaWidth).slice(0, 1)
  ctx.fillText(titleLines[0] || '', textStartX, footerTop + 68)

  ctx.fillStyle = theme.muted
  ctx.font = `500 18px ${sansFont}`
  const subText = [params.singer, params.album].filter(Boolean).join(' · ')
  if (subText) {
    const subLines = wrapTextLines(ctx, subText, maxMetaWidth).slice(0, 2)
    subLines.forEach((line, i) => {
      ctx.fillText(line, textStartX, footerTop + 102 + i * 26)
    })
  }

  // Traditional crimson ink seal stamp ("听")
  const sealSize = 46
  const sealX = width - padX - sealSize
  const sealY = footerTop + 56
  ctx.fillStyle = theme.sealBg
  ctx.beginPath()
  ctx.roundRect(sealX, sealY, sealSize, sealSize, 5)
  ctx.fill()
  ctx.strokeStyle = theme.sealInk
  ctx.globalAlpha = 0.35
  ctx.lineWidth = 1
  ctx.strokeRect(sealX + 3.5, sealY + 3.5, sealSize - 7, sealSize - 7)
  ctx.globalAlpha = 1
  ctx.fillStyle = theme.sealInk
  ctx.font = `700 24px ${serifFont}`
  const sealChar = '听'
  const charWidth = ctx.measureText(sealChar).width
  ctx.fillText(sealChar, sealX + (sealSize - charWidth) / 2, sealY + 32)
  return true
}
