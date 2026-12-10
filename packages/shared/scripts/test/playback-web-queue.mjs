// Run after pnpm build:web. Uses only a copied build and fresh server/client data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, cp, mkdir, writeFile, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { makeWav } from './playback-fixture.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const base = await realpath(tmpdir()),
  dir = await mkdtemp(path.join(base, 'anylisten-queue-'))
const media = path.join(dir, 'media'),
  data = path.join(dir, 'data'),
  password = randomUUID()
let child, browser
try {
  await cp(new URL('../../../../build/', import.meta.url), path.join(dir, 'build'), { recursive: true })
  for (const file of ['playback-pcm.mjs', 'playback-worklet.js'])
    await cp(new URL('./' + file, import.meta.url), path.join(dir, 'build/public', file))
  await mkdir(media)
  await mkdir(path.join(data, 'app'), { recursive: true })
  for (const [i, name] of ['Tone-A', 'Tone-B'].entries()) await writeFile(path.join(media, name + '.wav'), makeWav(i))
  const reserve = createServer().listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const port = reserve.address().port
  await new Promise((r) => reserve.close(r))
  const url = `http://127.0.0.1:${port}`
  child = spawn(process.execPath, [path.join(dir, 'build/index.cjs')], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      DATA_PATH: data,
      LOGIN_PWD: password,
      BIND_IP: '127.0.0.1',
      PORT: String(port),
      ALLOW_PUBLIC_DIR: media,
      HTTP_PROXY: 'http://127.0.0.1:1',
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error(`server exited ${child.exitCode}`)
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false
      )
    )
      break
    await delay(100)
  }
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    args: ['--autoplay-policy=no-user-gesture-required'],
  })
  const page = await browser.newPage({ locale: 'en-US' })
  await page.addInitScript(() => {
    // Observe detached Audio elements too. Construction and all playback methods stay native.
    const events = (window.playbackProbe = [])
    window.probeAudioElements = []
    let count = 0
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const el = Reflect.construct(target, args),
          id = ++count
        window.probeAudioElements.push(el)
        const files = new Map()
        for (const type of ['playing', 'ended', 'waiting', 'stalled', 'error'])
          el.addEventListener(type, (e) => {
            if (!el.currentSrc || el.muted) return
            if (!files.has(el.currentSrc)) files.set(el.currentSrc, files.size + 1)
            events.push({
              id,
              file: files.get(el.currentSrc),
              type,
              title: navigator.mediaSession?.metadata?.title,
              ms: performance.now(),
              trusted: e.isTrusted,
              pos: el.currentTime,
              duration: el.duration,
            })
          })
        return el
      },
    })
  })
  await page.goto(url)
  await page.getByRole('textbox', { name: 'Enter login password' }).fill(password)
  await page.getByRole('button', { name: 'submit' }).click()
  await page.getByRole('button', { name: 'Favorites', exact: true }).click({ button: 'right' })
  await page.getByRole('button', { name: 'Add local folder' }).click()
  await page.getByRole('listbox').getByRole('button', { name: media }).dblclick()
  await page.getByRole('button', { name: 'Confirm' }).click()
  await page.getByRole('button', { name: /Tone-A local WAV/ }).waitFor()
  await page.getByRole('button', { name: /Tone-B local WAV/ }).waitFor()
  if (process.env.PCM_TAP === '1') {
    await page.evaluate(async () => {
      const main = window.probeAudioElements.filter(
        (a) => a.autoplay && a.crossOrigin === 'anonymous' && !a.muted && !a.srcObject
      )
      if (main.length !== 1) throw Error('main Audio not uniquely identifiable')
      window.pcm = await (await import('/playback-pcm.mjs')).attachPcmTap()
      window.pcm.attach(main[0])
    })
  }
  await page.getByRole('button', { name: 'Play all', exact: true }).click()
  try {
    await page.waitForFunction(() => window.playbackProbe.filter((e) => e.type === 'ended').length >= 2, null, { timeout: 15000 })
  } catch (err) {
    console.error(await page.evaluate(() => window.playbackProbe), await page.locator('body').ariaSnapshot())
    throw err
  }
  const events = await page.evaluate(() => window.playbackProbe)
  const [a, b] = events.filter((e) => e.type === 'ended')
  const next = events.find((e) => e.type === 'playing' && e.ms >= a.ms && e.id === a.id && e.file === b.file)
  assert.ok(next && a.file !== b.file && a.id === b.id && a.pos > 0.9 && b.pos > 0.9, JSON.stringify(events))
  assert.ok(events.every((e) => e.trusted && e.type !== 'error'))
  const timings = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => e.initiatorType === 'audio')
      .map((e) => ({ ms: e.startTime, ttfbMs: e.responseStart - e.requestStart }))
  )
  const graphQuietGapMs = await page.evaluate(() => window.pcm?.gap() ?? null)
  if (process.env.SCREEN_DIR) {
    const out = process.env.SCREEN_DIR
    await mkdir(out, { recursive: true })
    const recordLayout = async (screen, width) => {
      const layout = await page.evaluate(() => {
        const dimensions = (el) => ({
          tag: el.tagName,
          className: el.className,
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
          height: el.getBoundingClientRect().height,
          top: el.getBoundingClientRect().top,
          bottom: el.getBoundingClientRect().bottom,
          scrollLeft: el.scrollLeft,
          left: el.getBoundingClientRect().left,
          right: el.getBoundingClientRect().right,
        })
        const selectors = [
          'html',
          'body',
          '#app',
          '.player',
          '.player-detail-main',
          '.player-detail-main > *',
          '.left-info > *',
          '.right-lyric-content',
          '.play-detail',
          '[role="listbox"]',
        ]
        return {
          viewport: innerWidth,
          scrollX,
          elements: selectors.flatMap((selector) =>
            [...document.querySelectorAll(selector)].filter((el) => el.clientWidth).map(dimensions)
          ),
          outside: [...document.querySelectorAll('div')]
            .filter((el) => el.clientWidth > 0 && el.getBoundingClientRect().width > innerWidth + 1)
            .slice(0, 12)
            .map(dimensions),
        }
      })
      await writeFile(path.join(out, `${screen}-${width}.json`), JSON.stringify(layout, null, 2))
    }
    for (const width of [1280, 680]) {
      await page.setViewportSize({ width, height: 800 })
      await page.getByRole('button', { name: 'Play queue', exact: true }).click()
      await page.waitForTimeout(650) // Svelte popup debounces hover and animates in.
      await recordLayout('queue', width)
      await page.screenshot({ path: path.join(out, `queue-${width}.png`), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await page.locator('.player-inner .container .btn').first().click()
      const main = page.locator('.player-detail-main')
      await main.waitFor()
      const cols = await main.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      assert.equal(cols, width > 720 ? 2 : 1)
      await page.waitForTimeout(650) // Fly-in animation runs after mount.
      await recordLayout('detail', width)
      await page.screenshot({ path: path.join(out, `detail-${width}.png`), animations: 'disabled' })
      await page.getByRole('button', { name: /Hide now playing view/ }).click()
      await page.locator('.play-detail').waitFor({ state: 'hidden' })
    }
  }
  await page.getByRole('tab', { name: 'Settings' }).click()
  console.log(
    JSON.stringify(
      {
        evidence: 'real Web view-main queue; local files bypass remote prefetch',
        browser: browser.version(),
        eventGapMs: next.ms - a.ms,
        bStartupWaiting: events.filter((e) => e.id === b.id && e.file === b.file && e.type === 'waiting' && e.ms <= next.ms)
          .length,
        bRebufferWaiting: events.filter(
          (e) => e.id === b.id && e.file === b.file && e.type === 'waiting' && e.ms > next.ms && e.ms <= b.ms
        ).length,
        bTtfbMs: timings.find((t) => t.ms >= a.ms && t.ms <= next.ms)?.ttfbMs ?? null,
        graphQuietGapMs,
        events,
        timings,
      },
      null,
      2
    )
  )
} finally {
  await browser?.close()
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'close')
    child.kill()
    await closed
  }
  if (path.dirname(await realpath(dir)) === base && path.basename(dir).startsWith('anylisten-queue-'))
    await rm(dir, { recursive: true })
}
