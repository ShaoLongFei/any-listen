# Koda Architecture

## Overview

Koda（声章）is a cross-platform music player and self-hosted web server built as a pnpm + Flutter monorepo with a unified **16-skin Aurora multi-material design system** (defaulting to `koda_aurora_night`):

- **Electron Desktop** (`packages/desktop`): Cross-platform desktop shell (macOS / Windows / Linux) with native window, system tray, desktop lyrics window, and global hotkeys.
- **Web Server** (`packages/web-server`): Self-hosted Koa HTTP + encrypted WebSocket server with passwordless per-device local account isolation and SSRF-hardened media proxying.
- **Android Mobile** (`packages/mobile`): Standalone offline-capable Flutter ARM64 client running the shared JavaScript catalog and source engines inside QuickJS with local SQLite WAL, Media3 ExoPlayer, and JamesDSP audio effects.
- **Shared Core** (`packages/shared/app`, `packages/shared/host-core`): Platform-agnostic playback preparation, multi-source racing, dual-timescale scoring, shared 10 GiB LRU download cache, offline download manager, SQLite database service, and proxy streaming.
- **UI Packages** (`packages/view-main`, `packages/view-lyric`): Svelte 5 frontend views consuming a unified typed IPC contract (`packages/shared/types`, `packages/shared/contracts`).

## Package Map

| Package | Role |
| :--- | :--- |
| `packages/view-main` | Main Svelte 5 player UI (Discover, Charts, Songlists, Search, Playlists, Downloads, PlayDetail with vinyl disc / ambient comment wall / lyric postcard, Command Palette, Settings). |
| `packages/view-lyric` | Desktop / standalone lyric display view. |
| `packages/web-server` | Web host: Koa static + SSRF-hardened audio proxy routes, passwordless `/ipc/ah` device pairing, WebSocket IPC, `AsyncLocalStorage` per-device account routing, `/healthz` and SLO observability. |
| `packages/desktop` | Electron host: main window, desktop lyric window, system tray, global hotkeys, user-data migration, and native theme chrome. |
| `packages/mobile` | Standalone Flutter Android/iOS client (QuickJS engine host, Material 3 16-skin system, offline downloads, JamesDSP, roam radio, crash diagnostics). |
| `packages/shared/app` | Core services: `proxyServer` (shared audio download cache), `resources` (multi-source racing, quality scoring, 4-tier prefetcher, diagnostics), `download` (offline downloads & ref-count GC), `roam` (personal roam radio), `worker/dbService` (SQLite), `worker/extensionService` (built-in catalog & source engines). |
| `packages/shared/host-core` | Shared Desktop & Web preload, IPC handlers, extension orchestration, and business host adapters. |
| `packages/shared/common` | Shared constants, default settings, cross-platform search aggregator, and utility helpers. |
| `packages/shared/contracts` | Cross-runtime contract constants and golden parity tests (`pnpm contracts:check`). |
| `packages/shared/theme` | Single-source-of-truth 16-skin design tokens (`skins/definitions.mjs` → `generateSkins.mjs` → `journal-tokens.css`, `skins-tokens.css`, `skins-meta.js`) with automated WCAG AA contrast checks. |
| `packages/shared/i18n` | Multilingual copy (`zh-cn`, `zh-tw`, `en-us`). |
| `packages/shared/types` | Global `Koda.*` TypeScript definitions for IPC, music models, and settings. |
| `packages/shared/scripts` | Unified Vite/esbuild bundlers (`pack-web.ts`, `pack-desktop.ts`), dev runners, unit/coverage test runners, canary harness, and atomic production deployment script. |

## Data & Cache Boundaries

- **Per-device isolated user state (Web)**: `DATA_PATH/app/accounts/<deviceId>/` holds each browser device's SQLite database (playlists, queue, history, edited lyrics) and JSON settings/state stores. Desktop runs single-profile directly under `DATA_PATH/app/`.
- **Global shared cache**: Online media (`cache/proxy/shared` + metadata index) and shared metadata caches (`music_url`, raw `lyric`, source scores) are shared globally across all devices so prefetched and played tracks benefit every client immediately.

## Quality Gates

```bash
pnpm contracts:check   # Verifies cross-runtime constants parity
pnpm test              # Runs all tsx + node unit and integration tests
pnpm test:coverage     # Runs Node/TS tests with V8 LCOV coverage reporting
pnpm test:coverage:all # Runs Node/TS + Flutter coverage and generates combined summary & badges
pnpm check:types       # Type-checks all 7 TypeScript / Svelte workspace packages
pnpm build:all         # Builds both Electron desktop bundle and Web server bundle
pnpm test:canary       # Builds Web server and executes output, theme, and live HTTP/WS canary checks
```
