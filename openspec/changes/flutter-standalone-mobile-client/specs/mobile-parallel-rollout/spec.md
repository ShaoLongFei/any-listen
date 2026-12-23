## ADDED Requirements

### Requirement: Isolated parallel package without disrupting existing targets
The new Flutter mobile client SHALL reside in `packages/mobile/` alongside existing `packages/android/`, `packages/desktop/`, and `packages/web-server/`, ensuring existing desktop, web, and legacy Android build and test commands remain completely unaffected throughout parallel development.

#### Scenario: Existing monorepo builds and tests remain green during parallel development
- **WHEN** developers run `pnpm test`, `pnpm check:types`, `pnpm build:web`, `pnpm build:desktop`, or legacy `pnpm build:android` while `packages/mobile/` is under development
- **THEN** all existing checks and builds succeed identically to before `packages/mobile/` was introduced

### Requirement: Automated shared engine asset synchronization
The repository SHALL provide a deterministic asset sync script (`packages/mobile/scripts/sync-engine-assets.mjs`) that copies `providerBundle.js`, `isolate-preload.js`, `manifest.json`, and verified source scripts from `packages/shared/` into `packages/mobile/assets/engine/` and validates SHA-256 checksums before mobile builds.

#### Scenario: Sync script keeps mobile engine assets aligned with shared sources
- **WHEN** `sync-engine-assets.mjs` runs before building Android or iOS artifacts
- **THEN** `packages/mobile/assets/engine/` matches the exact versions and SHA-256 digests defined in `packages/shared/scripts/sourceCatalog/manifest.json`

### Requirement: Staged validation gate before replacing legacy Android package
The legacy `packages/android` package SHALL NOT be removed or replaced as the default `build:android` target until `packages/mobile` passes defined Android and iOS parity acceptance checks, including parallel side-by-side preview testing via a distinct application ID suffix.

#### Scenario: Preview build installs alongside legacy Android app
- **WHEN** a developer builds the parallel preview flavor of `packages/mobile` on Android
- **THEN** it installs alongside the existing `com.anylisten.android` app without overwriting user data, allowing direct side-by-side A/B verification

#### Scenario: Cutover replaces legacy Android entry cleanly
- **WHEN** all Android and iOS acceptance criteria pass and the team approves cutover
- **THEN** `packages/mobile` adopts the production application IDs, root build scripts point to `packages/mobile` (`build:android` and `build:ios`), and `packages/android` is archived/removed in a dedicated follow-up commit
