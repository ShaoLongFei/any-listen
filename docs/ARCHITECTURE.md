# Any Listen Architecture

## Overview

Any Listen is a dual-target music player built as a pnpm monorepo with a fixed **B1「唱片月刊」** visual system:

- **Electron Desktop** (`packages/desktop`): Cross-platform desktop shell (macOS / Windows / Linux) with native window, system tray, desktop lyrics window, and local file dialogs.
- **Web Server** (`packages/web-server`): Self-hosted Koa HTTP + encrypted WebSocket server with passwordless per-device local account isolation.
- **Shared Core** (`packages/shared/app`): Platform-agnostic playback preparation, multi-source racing, scoring, shared download cache, SQLite database service, and proxy streaming.
- **UI Packages** (`packages/view-main`, `packages/view-lyric`): Svelte 5 frontend views consuming a unified typed IPC contract (`packages/shared/types`).

## Package Map

| Package | Role |
| :--- | :--- |
| `packages/view-main` | Main player UI (Discover, Charts, Songlists, Search, Playlists, PlayDetail, Settings, Logs). |
| `packages/view-lyric` | Desktop / standalone lyric display view. |
| `packages/web-server` | Web host: Koa static + audio proxy routes, passwordless `/ipc/ah` device pairing, WebSocket IPC, `AsyncLocalStorage` per-device account routing. |
| `packages/desktop` | Electron host: main window, desktop lyric window, system tray, global hotkeys, native file dialogs. |
| `packages/shared/app` | Core services: `proxyServer` (shared audio download cache), `resources` (8-way source racing, quality scoring, 4-tier prefetcher, diagnostics), `worker/dbService` (SQLite), `worker/extensionService` (online catalog & source engines). |
| `packages/shared/theme` | Canonical B1 Journal design tokens (`journal-tokens.css`, `journal.js`). |
| `packages/shared/types` | Global `AnyListen.*` TypeScript definitions for IPC, music models, and settings. |
| `packages/shared/scripts` | Unified Vite/esbuild bundlers (`pack-web.ts`, `pack-desktop.ts`), dev runners, test suite runner, canary harness, and production deployment script. |

## Data & Cache Boundaries

- **Per-device isolated user state (Web)**: `DATA_PATH/app/accounts/<deviceId>/` holds each browser device's SQLite database (playlists, queue, history, edited lyrics) and JSON settings/state stores. Desktop runs single-profile directly under `DATA_PATH/app/`.
- **Global shared cache**: Online media (`cache/proxy/shared` + metadata index) and shared metadata caches (`music_url`, raw `lyric`, source scores) are shared globally across all devices so prefetched and played tracks benefit every client immediately.

## Quality Gates

```bash
pnpm test          # Runs all tsx + node unit and integration tests
pnpm check:types   # Runs svelte-check across view-main and view-lyric
pnpm build:all     # Builds both Electron desktop bundle and Web server bundle
pnpm test:canary   # Builds Web server and executes output, theme, and live HTTP/WS canary checks
```
