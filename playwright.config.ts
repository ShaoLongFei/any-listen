import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright E2E configuration for the Any Listen Web edition.
 *
 * Architecture note:
 * - Desktop and Mobile clients are 100% standalone, login-free, and require NO server.
 * - This suite strictly validates the Web edition end-to-end against a locally built
 *   `web-server` (`build/index.cjs`) launched on an ephemeral localhost port with an
 *   isolated temp `DATA_PATH` and deterministic local audio/catalog fixtures.
 *
 * Run via:
 *   pnpm exec playwright test
 *   # or with automatic web build check:
 *   node packages/shared/scripts/test/run-e2e.mjs
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    locale: 'en-US',
    viewport: { width: 1280, height: 820 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        locale: 'en-US',
        viewport: { width: 1280, height: 820 },
        launchOptions: {
          args: ['--autoplay-policy=no-user-gesture-required'],
        },
      },
    },
  ],
})
