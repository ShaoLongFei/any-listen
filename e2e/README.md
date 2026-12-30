# Any Listen Web Edition E2E Suite (Playwright)

Deterministic end-to-end tests validating the **Web edition** against a locally built `web-server` release (`build/index.cjs`).

> **Architecture Red Line:** Desktop and Mobile clients are 100% standalone, login-free, and require no server. This E2E suite strictly targets the Web edition (`packages/web-server` + `packages/view-main`).

## How It Works (Zero Flake, Zero External Network)

1. **Isolated Server Harness (`e2e/fixtures/webServerHarness.ts`):**
   - Copies the locally built `build/` release into a fresh temporary directory under `os.tmpdir()`.
   - Allocates an ephemeral `127.0.0.1` port and starts `node index.cjs` with isolated `DATA_PATH` and `LOG_PATH`, plus `HTTP_PROXY=http://127.0.0.1:1` to blackhole accidental external traffic.
   - Tears down the server process and deletes all temp files on completion.
2. **Deterministic Media Server (`e2e/fixtures/fixtureServer.ts` + `e2e/fixtures/audio.ts`):**
   - Generates real CBR 128 kbps / 44.1 kHz MPEG-1 Layer 3 (MP3) buffers (75s, ~1.14 MiB) with valid ID3v2.3 headers and valid 1×1 PNG cover art in memory.
   - Serves `/tracks/:id.mp3` with full RFC 7233 `Range` / `206 Partial Content` / `416` support.
3. **Local Fixture Extension (`e2e/fixtures/fixtureExtension.ts`):**
   - Installs a self-contained `e2e-fixture-catalog` extension into `<DATA_PATH>/app/extension/ext/` before server boot.
   - Serves deterministic catalog search, playback URLs, lyrics, covers, playlists, and charts pointing exclusively to the local fixture media server.

## Core User Journey (`e2e/core-journey.spec.ts`)

1. **Open Web app:** Verifies passwordless device login, shell navigation, Discover view, and zero uncaught page/console errors.
2. **Search:** Submits a search query and verifies deterministic track results render.
3. **Play:** Clicks play on Track 1, verifies PlayBar title & Pause button transition, and confirms `<audio>` plays cleanly from `/api/p_static/` with advancing `currentTime`.
4. **Seek (HTTP 206):** Seeks the progress bar to ~72% and verifies both HTTP `206 Partial Content` Range responses (`Content-Range: bytes ...`) and updated playback position / slider state.
5. **Next Track:** Clicks `Next track` and verifies clean transition to Track 2 with a fresh active audio stream.
6. **Download:** Favorites Track 1 and triggers download via the quality modal, then verifies the task completes into `My Downloads → Singles` with the queue draining to `0`.
7. **Reload Persistence:** Changes a setting (`Crossfade → 2s`), reloads the page, and verifies Settings, Favorites playlist, Downloaded singles, and PlayBar track state all survive refresh with zero page/console errors.

## Running Locally

```bash
# 1. Build the Web release (skipped automatically by run-e2e.mjs if build/ already exists)
pnpm build:web

# 2. Run via Playwright directly
pnpm exec playwright test

# Or run via the self-contained runner (auto-builds if needed; pass --build to force rebuild)
pnpm test:e2e
# equivalent to:
node packages/shared/scripts/test/run-e2e.mjs
```
