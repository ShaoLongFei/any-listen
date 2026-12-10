// PLAYWRIGHT_PATH may point at an existing local playwright module; no installer is run.
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { serveFixture } from './playback-fixture.mjs'

const { chromium, _electron } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { server, url } = await serveFixture()
const base = await realpath(tmpdir()),
  dir = await mkdtemp(path.join(base, 'anylisten-renderer-'))
let browser
try {
  let page, version
  if (process.env.ELECTRON_PATH) {
    browser = await _electron.launch({
      executablePath: process.env.ELECTRON_PATH,
      args: [
        '--user-data-dir=' + dir,
        '--autoplay-policy=no-user-gesture-required',
        fileURLToPath(new URL('./playback-electron.cjs', import.meta.url)),
      ],
      env: { ...process.env, PLAYBACK_FIXTURE_URL: url },
    })
    page = await browser.firstWindow()
    version = await browser.evaluate(() => process.versions.electron + ' / Chromium ' + process.versions.chrome)
  } else {
    browser = await chromium.launch({
      channel: process.env.CHROME_CHANNEL || 'chrome',
      args: ['--autoplay-policy=no-user-gesture-required'],
    })
    page = await browser.newPage()
    await page.goto(url)
    version = browser.version()
  }
  await page.getByRole('button', { name: 'Measure fixture' }).click()
  await page.waitForFunction(() => document.querySelector('#result').textContent !== '')
  const runs = JSON.parse(await page.locator('#result').innerText())
  console.log(
    JSON.stringify({ evidence: 'fixture only; pre-device Web Audio graph, no listening test', browser: version, runs }, null, 2)
  )
  assert.ok(Array.isArray(runs), runs.error)
  assert.deepEqual(
    runs.map((x) => x.upstreamReadsOnSwitch),
    [1, 0]
  )
  for (const run of runs) {
    assert.ok(run.events.every((e) => e.trusted && e.type !== 'error'))
    assert.ok(run.eventGapMs >= 0 && run.ttfbMs !== null && Number.isFinite(run.graphQuietGapMs))
  }
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  if (path.dirname(await realpath(dir)) === base && path.basename(dir).startsWith('anylisten-renderer-'))
    await rm(dir, { recursive: true })
}
