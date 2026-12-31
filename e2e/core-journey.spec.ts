import { expect, test, type Page, type Response } from '@playwright/test'

import { FIXTURE_TRACKS } from './fixtures/fixtureServer'
import { startWebServerHarness, type WebServerHarness } from './fixtures/webServerHarness'

declare global {
  interface Window {
    __e2eAudioElements?: HTMLAudioElement[]
    __e2eAudioEvents?: Array<{
      id: number
      type: string
      src: string
      currentTime: number
      duration: number
      paused: boolean
      readyState: number
    }>
  }
}

interface RecordedAudioResponse {
  url: string
  status: number
  rangeRequest?: string
  contentRange?: string
  contentType?: string
}

async function installAudioProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const audioElements: HTMLAudioElement[] = []
    const audioEvents: NonNullable<Window['__e2eAudioEvents']> = []
    window.__e2eAudioElements = audioElements
    window.__e2eAudioEvents = audioEvents

    let nextId = 0
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const el = Reflect.construct(target, args) as HTMLAudioElement
        const id = ++nextId
        audioElements.push(el)
        for (const type of ['play', 'playing', 'seeked', 'pause', 'ended', 'error']) {
          el.addEventListener(type, () => {
            if (!el.currentSrc || el.muted) return
            audioEvents.push({
              id,
              type,
              src: el.currentSrc,
              currentTime: el.currentTime,
              duration: Number.isFinite(el.duration) ? el.duration : 0,
              paused: el.paused,
              readyState: el.readyState,
            })
          })
        }
        return el
      },
    })
  })
}

async function getPrimaryAudioState(page: Page) {
  return page.evaluate(() => {
    const elements = window.__e2eAudioElements ?? []
    const active = elements.find(
      (el) => Boolean(el.currentSrc) && !el.muted && !el.srcObject && el.currentSrc.includes('/api/p_static/')
    )
    if (!active) return null
    return {
      src: active.currentSrc,
      currentTime: active.currentTime,
      duration: Number.isFinite(active.duration) ? active.duration : 0,
      paused: active.paused,
      readyState: active.readyState,
      errorCode: active.error?.code ?? null,
    }
  })
}

test.describe('Web Edition Core User Journey (Deterministic Local Fixtures)', () => {
  let harness: WebServerHarness

  test.beforeAll(async () => {
    harness = await startWebServerHarness()
  })

  test.afterAll(async () => {
    await harness?.stop()
  })

  test('open shell -> search -> play -> seek (HTTP 206) -> next track -> download -> reload persistence', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    const consoleErrors: string[] = []
    const audioResponses: RecordedAudioResponse[] = []

    page.on('pageerror', (err) => {
      pageErrors.push(`${err.name}: ${err.message}`)
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })
    page.on('response', (res: Response) => {
      const url = res.url()
      if (!url.includes('/api/p_static/')) return
      const reqHeaders = res.request().headers()
      const resHeaders = res.headers()
      audioResponses.push({
        url,
        status: res.status(),
        rangeRequest: reqHeaders['range'],
        contentRange: resHeaders['content-range'],
        contentType: resHeaders['content-type'],
      })
    })

    await installAudioProbe(page)

    const [track1, track2] = FIXTURE_TRACKS

    // ------------------------------------------------------------------
    // 1. Open Web app -> verify shell renders cleanly with zero errors
    // ------------------------------------------------------------------
    await test.step('1. Open Web app and verify shell renders cleanly', async () => {
      await page.goto(harness.baseUrl, { waitUntil: 'domcontentloaded' })

      // Passwordless Web device login completes automatically and mounts the main shell.
      await expect(page.getByRole('combobox', { name: 'Search something...' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Favorites' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'My Downloads' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible()

      // Discover hero should render from our local E2E fixture extension (zero external network).
      await expect(page.getByRole('heading', { name: 'Deterministic E2E Showcase' })).toBeVisible()
      await expect(page.getByRole('slider', { name: 'Playback progress' })).toBeVisible()

      expect(pageErrors, 'Expected zero uncaught page errors on initial load').toEqual([])
      expect(consoleErrors, 'Expected zero console errors on initial load').toEqual([])
    })

    // ------------------------------------------------------------------
    // 2. Search for a track -> verify search results render
    // ------------------------------------------------------------------
    await test.step('2. Search for a track and verify deterministic search results', async () => {
      const searchBox = page.getByRole('combobox', { name: 'Search something...' })
      await searchBox.click()
      await searchBox.fill('E2E')
      await searchBox.press('Enter')

      // Ensure our deterministic local fixture source chip is active.
      const fixtureSourceBtn = page.getByRole('button', { name: 'E2E Fixture', exact: true })
      await expect(fixtureSourceBtn).toBeVisible()
      if ((await fixtureSourceBtn.getAttribute('aria-pressed')) !== 'true') {
        await fixtureSourceBtn.click()
      }

      await expect(page.getByText(track1.name, { exact: true }).first()).toBeVisible()
      await expect(page.getByText(track2.name, { exact: true }).first()).toBeVisible()
    })

    // ------------------------------------------------------------------
    // 3. Click play -> verify playback status transitions & audio stream starts
    // ------------------------------------------------------------------
    await test.step('3. Click play and verify playback transitions & audio starts cleanly', async () => {
      const firstRow = page.locator('[role="button"]').filter({ hasText: track1.name }).first()
      await expect(firstRow).toBeVisible()
      await firstRow.hover()

      const rowPlayBtn = firstRow.getByRole('button', { name: 'Play', exact: true })
      await expect(rowPlayBtn).toBeVisible()
      await rowPlayBtn.click()

      // PlayBar updates with track title and transitions Play button -> Pause.
      await expect(page.locator('.player-inner, .play-bar, footer, .container').getByText(track1.name).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

      // Verify real <audio> element is playing cleanly from /api/p_static/ and time advances.
      await expect
        .poll(
          async () => {
            const state = await getPrimaryAudioState(page)
            return state && !state.paused && state.readyState >= 2 && state.errorCode === null && state.currentTime > 0.15
              ? state
              : null
          },
          { timeout: 15_000, message: 'Expected <audio> element to start playing and advance currentTime' }
        )
        .not.toBeNull()

      const state = await getPrimaryAudioState(page)
      expect(state).not.toBeNull()
      expect(state!.duration).toBeGreaterThan(60)
      expect(state!.errorCode).toBeNull()

      const audioErrors = await page.evaluate(() =>
        (window.__e2eAudioEvents ?? []).filter((e) => e.type === 'error')
      )
      expect(audioErrors).toEqual([])
    })

    // ------------------------------------------------------------------
    // 4. Seek progress bar -> verify HTTP 206 range request & position update
    // ------------------------------------------------------------------
    await test.step('4. Seek progress bar and verify HTTP 206 Range request + position update', async () => {
      const slider = page.getByRole('slider', { name: 'Playback progress' })
      await expect(slider).toBeVisible()
      const box = await slider.boundingBox()
      expect(box, 'Progress slider must have a visible bounding box').not.toBeNull()

      const beforeState = await getPrimaryAudioState(page)
      expect(beforeState).not.toBeNull()
      const beforeTime = beforeState!.currentTime

      // Click at 72% along the progress bar (~54s into the 75s MP3 fixture).
      const targetX = box!.x + box!.width * 0.72
      const targetY = box!.y + box!.height / 2
      await page.mouse.move(targetX, targetY)
      await page.mouse.down()
      await page.mouse.up()

      // Verify audio currentTime jumped forward substantially and slider aria-valuenow updated.
      await expect
        .poll(
          async () => {
            const s = await getPrimaryAudioState(page)
            return s ? s.currentTime : 0
          },
          { timeout: 10_000, message: 'Expected audio currentTime to advance after seeking to ~72%' }
        )
        .toBeGreaterThan(Math.max(beforeTime + 25, 40))

      await expect
        .poll(async () => Number(await slider.getAttribute('aria-valuenow') ?? '0'), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(60)

      // Verify real HTTP 206 Partial Content with RFC 7233 Content-Range was served for the audio stream.
      await expect
        .poll(
          () =>
            audioResponses.filter(
              (r) => r.status === 206 && Boolean(r.contentRange?.startsWith('bytes '))
            ).length,
          { timeout: 10_000, message: 'Expected HTTP 206 Partial Content Range response for audio stream/seek' }
        )
        .toBeGreaterThan(0)

      const partialResponses = audioResponses.filter(
        (r) => r.status === 206 && Boolean(r.contentRange?.startsWith('bytes '))
      )
      expect(partialResponses.length).toBeGreaterThan(0)
      expect(partialResponses.some((r) => Boolean(r.rangeRequest?.startsWith('bytes=')))).toBe(true)
      expect(
        partialResponses.some((r) => {
          const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.contentRange ?? '')
          return Boolean(match && Number(match[3]) > 1_000_000 && r.contentType?.includes('audio/mpeg'))
        }),
        `Expected 206 audio/mpeg Content-Range for full >1MB MP3 fixture, got: ${JSON.stringify(partialResponses)}`
      ).toBe(true)

      // Verify <audio> actually fired a native `seeked` event at the updated position.
      await expect
        .poll(
          async () =>
            page.evaluate(() =>
              (window.__e2eAudioEvents ?? []).some((e) => e.type === 'seeked' && e.currentTime > 40)
            ),
          { timeout: 5_000, message: 'Expected native HTMLAudioElement seeked event after progress bar seek' }
        )
        .toBe(true)
    })

    // ------------------------------------------------------------------
    // 5. Switch to next track -> verify track changes cleanly
    // ------------------------------------------------------------------
    await test.step('5. Switch to next track and verify track changes cleanly', async () => {
      const prevSrc = (await getPrimaryAudioState(page))?.src ?? ''

      await page.getByRole('button', { name: 'Next track', exact: true }).click()

      // PlayBar updates to Track 2 ("E2E Midnight Echo") and a new audio stream begins playing.
      await expect(page.locator('.track-trigger .name')).toContainText(track2.name)
      await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

      await expect
        .poll(
          async () => {
            const state = await getPrimaryAudioState(page)
            return state &&
              state.src !== prevSrc &&
              !state.paused &&
              state.readyState >= 2 &&
              state.errorCode === null &&
              state.currentTime > 0.1
              ? state
              : null
          },
          { timeout: 15_000, message: 'Expected next track audio stream to load and play cleanly' }
        )
        .not.toBeNull()
    })

    // ------------------------------------------------------------------
    // 6. Trigger download -> verify download enters queue / completes cleanly
    // ------------------------------------------------------------------
    await test.step('6. Trigger download and verify download completes cleanly', async () => {
      // Also favorite Track 1 from search results so Step 7 can verify Favorites playlist persistence.
      const firstRow = page.locator('[role="button"]').filter({ hasText: track1.name }).first()
      await expect(firstRow).toBeVisible()

      const favBtn = firstRow.getByRole('button', { name: 'Favorite', exact: true })
      await expect(favBtn).toBeVisible()
      await favBtn.click()
      await expect(firstRow.getByRole('button', { name: 'Unfavorite', exact: true })).toBeVisible()

      // Hover and click the Download button on Track 1.
      await firstRow.hover()
      const dlBtn = firstRow.getByRole('button', { name: 'Download', exact: true })
      await expect(dlBtn).toBeVisible()
      await dlBtn.click()

      // Download quality modal opens -> click "Start download".
      await expect(page.getByText('Download track')).toBeVisible()
      await page.getByRole('button', { name: 'Start download', exact: true }).click()

      // Navigate to My Downloads and verify Track 1 completes into the Singles tab.
      await page.getByRole('link', { name: /My Downloads/ }).click()
      await expect(page.getByRole('heading', { name: 'My Downloads' })).toBeVisible()

      const singlesTab = page.locator('#downloads-tab-singles')
      await expect(singlesTab).toBeVisible()
      await singlesTab.click()

      await expect(page.locator('#downloads-panel-singles').getByText(track1.name)).toBeVisible({ timeout: 20_000 })
      // Verify queue drains cleanly after completion (0 active/failed tasks remaining).
      await expect(page.locator('#downloads-tab-queue .tab-count')).toHaveText('0', { timeout: 20_000 })
    })

    // ------------------------------------------------------------------
    // 7. Change a persisted setting, reload page, and verify state survives refresh
    // ------------------------------------------------------------------
    await test.step('7. Update setting, reload page, and verify state/playlist/settings survive refresh', async () => {
      // Navigate to Settings -> Playback and switch Crossfade to 2s so we also verify settings persistence.
      await page.getByRole('link', { name: 'Settings', exact: true }).click()
      const playbackSectionBtn = page.getByRole('button', { name: 'Playback', exact: true })
      await expect(playbackSectionBtn).toBeVisible()
      await playbackSectionBtn.click()
      const crossfade2sInput = page.locator('input[id="appSetting_player.crossfadeSeconds_radio_2"]')
      const crossfade2sLabel = page.locator('label[for="appSetting_player.crossfadeSeconds_radio_2"]')
      await expect(crossfade2sLabel).toBeVisible()
      await crossfade2sLabel.click()
      await expect(crossfade2sInput).toBeChecked()

      // Reload the entire Web app.
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('combobox', { name: 'Search something...' })).toBeVisible()

      // 7a. Persisted Setting survives reload.
      await page.getByRole('link', { name: 'Settings', exact: true }).click()
      const playbackSectionAfter = page.getByRole('button', { name: 'Playback', exact: true })
      await expect(playbackSectionAfter).toBeVisible()
      await playbackSectionAfter.click()
      await expect(page.locator('input[id="appSetting_player.crossfadeSeconds_radio_2"]')).toBeChecked()

      // 7b. Persisted Favorites playlist survives reload.
      await page.getByRole('link', { name: /Favorites/ }).click()
      await expect(page.getByText(track1.name, { exact: true }).first()).toBeVisible()

      // 7c. Persisted Downloaded track survives reload.
      await page.getByRole('link', { name: /My Downloads/ }).click()
      await expect(page.locator('#downloads-panel-singles').getByText(track1.name)).toBeVisible()

      // 7d. Persisted PlayBar track state survives reload.
      await expect(page.locator('.track-trigger .name')).toContainText(track2.name)

      // Final assertion: ZERO console errors and ZERO uncaught page errors across the entire journey.
      expect(pageErrors, 'Expected zero uncaught page errors across full E2E journey').toEqual([])
      expect(consoleErrors, 'Expected zero console errors across full E2E journey').toEqual([])
    })
  })

  test('deterministic MP3 fixture supports RFC 7233 206 Partial Content and 416 range boundaries', async ({
    request,
  }) => {
    const trackUrl = `${harness.fixtureServer.url}/tracks/${FIXTURE_TRACKS[0].id}.mp3`

    const partialRes = await request.get(trackUrl, {
      headers: { Range: 'bytes=0-1023' },
    })
    expect(partialRes.status()).toBe(206)
    expect(partialRes.headers()['accept-ranges']).toBe('bytes')
    expect(partialRes.headers()['content-type']).toBe('audio/mpeg')
    expect(partialRes.headers()['content-range']).toMatch(/^bytes 0-1023\/\d+$/)
    const partialBody = await partialRes.body()
    expect(partialBody.byteLength).toBe(1024)
    expect(partialBody.subarray(0, 3).toString('ascii')).toBe('ID3')

    const midRes = await request.get(trackUrl, {
      headers: { Range: 'bytes=500000-504095' },
    })
    expect(midRes.status()).toBe(206)
    expect(midRes.headers()['content-range']).toMatch(/^bytes 500000-504095\/\d+$/)
    expect((await midRes.body()).byteLength).toBe(4096)

    const oobRes = await request.get(trackUrl, {
      headers: { Range: 'bytes=99999999-' },
    })
    expect(oobRes.status()).toBe(416)
    expect(oobRes.headers()['content-range']).toMatch(/^bytes \*\/\d+$/)
  })

  test('aggregated search cards never collapse inside scrolling flex container', async ({ page }) => {
    await page.goto(harness.baseUrl, { waitUntil: 'domcontentloaded' })
    const searchBox = page.getByRole('combobox', { name: 'Search something...' })
    await expect(searchBox).toBeVisible()
    await searchBox.click()
    await searchBox.fill('E2E')
    await searchBox.press('Enter')

    const aggregatedBtn = page.locator('button.aggregated-chip')
    await expect(aggregatedBtn).toBeVisible()
    await aggregatedBtn.click()

    const cards = page.locator('.aggregated-list .song-card')
    await expect.poll(async () => cards.count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(FIXTURE_TRACKS.length)
    await expect(page.locator('.aggregated-list').getByText(FIXTURE_TRACKS[0].name).first()).toBeVisible()

    // Verify cards keep full natural height and scroll instead of collapsing when overflowing
    // the viewport (both at natural viewport height and under a tight 120px scroll container).
    const metrics = await page.evaluate(() => {
      const scroller = document.querySelector('.aggregated-list .cards-scroll') as HTMLElement | null
      if (!scroller) return null
      const sample = Array.from(scroller.querySelectorAll('.song-card')).slice(0, 10) as HTMLElement[]
      const naturalHeights = sample.map((el) => el.getBoundingClientRect().height)
      scroller.style.flex = 'none'
      scroller.style.height = '120px'
      return {
        clientHeight: scroller.clientHeight,
        scrollHeight: scroller.scrollHeight,
        naturalHeights,
        cards: sample.map((el) => ({
          height: el.getBoundingClientRect().height,
          flexShrink: getComputedStyle(el).flexShrink,
        })),
      }
    })

    expect(metrics).not.toBeNull()
    expect(metrics!.scrollHeight).toBeGreaterThan(metrics!.clientHeight + 60)
    for (const h of metrics!.naturalHeights) {
      expect(h).toBeGreaterThanOrEqual(60)
    }
    for (const card of metrics!.cards) {
      expect(card.flexShrink).toBe('0')
      expect(card.height).toBeGreaterThanOrEqual(60)
    }
  })
})
