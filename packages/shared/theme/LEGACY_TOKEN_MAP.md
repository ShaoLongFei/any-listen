# B1「唱片月刊」Legacy CSS Variable Compatibility Mapping

## Unique Canonical Mapping Location

All B1 design tokens and transitional legacy `--color-*` / `--background-*` / `--ui-*` compatibility variables are defined in **one single source**:

- CSS tokens & root rules: `packages/shared/theme/journal-tokens.css`
- JS runtime theme object (host IPC / Electron `BrowserWindow.backgroundColor`): `packages/shared/theme/journal.js`

This file is loaded at **first frame** on `:root` (covering `#root`, `#view`, and `body` portals alike) across all four product surfaces:
1. Device Web (`packages/view-main/index.html` via `packages/view-main/vite.config.js`)
2. Electron Main Window (`packages/view-main/index.html` via `packages/view-main/vite.config.js`)
3. Independent Lyric Window (`packages/view-lyric/index.html` via `packages/view-lyric/vite.config.js`)
4. Guest Page (`packages/web-server/src/server.ts` prepended into `/guest/player.css`)

## Mapped Legacy Variables

| Legacy Variable Group | Canonical B1 Target | Primary Remaining Consumers (to be progressively migrated in Phases 2–6) |
| --- | --- | --- |
| `--color-primary`, `--color-theme`, `--color-primary-alpha-*` | `#883449` (`--journal-accent`) + alpha steps | `Btn`, `Checkbox`, `Radio`, `Tab`, `SliderBar`, `highlight.less`, `Extenstion/ListItem`, `MusicComment` |
| `--color-primary-dark-*` | Burgundy dark ramp (`#7a2f42` → `#301119`) | `Modal`, `Image`, `notify/Item`, `Login`, `MusicHeartBtn`, `LyricPlayer`, `extensionDetail` |
| `--color-primary-light-100..900` | Warm rose-parchment ramp (`#9f5768` → `#f6f0e6`) | `PlayerProgressBar`, `Aside/MyList/ListItem`, `Image`, `SoundEffectBtn`, `Extenstion`, `Logs` |
| `--color-primary-light-1000`, `--color-content-background`, `--color-main-background` | `#faf6ed` (`--journal-paper`) | `app.less`, `Modal`, `Popup`, `Menu`, `notify/Item`, `PlayDetail`, Electron `BrowserWindow.backgroundColor` |
| `--color-app-background` | `#f1eadf` (`--journal-side`) | `app.less`, `PlayDetail` |
| `--color-000`..`--color-1000` | Warm paper-to-ink ramp (`#fffbf4` → `#322d29`) | `Modal`, `MusicList/ListItem`, `Aside/MyList/ListItem`, `PlayBar`, `LyricPlayer`, `MusicComment`, `highlight.less` |
| `--color-font`, `--color-font-label`, `--color-label`, `--color-secondary` | `#322d29` (`--journal-ink`), `#71645c` (`--journal-muted`) | All views, dialogs, form labels, extension forms |
| `--color-font-warning`, `--color-font-error`, `--color-error`, `--color-badge-*` | `#8f6224` (`--journal-warning`), `#a43e36` (`--journal-error`), `#52684d` (`--journal-success`), `#883449` | `Badge`, `PreparationBadge`, `extensionDetail`, `inputModal` |
| `--color-primary-background*`, `--color-button-*`, `--color-primary-font*`, `--color-nav-font`, `--color-border` | `#eadbd5` / `#efe4db` / `#e4d1c8` (`--journal-wash*`), `#883449`, `#d9cfc1` (`--journal-line`) | `Btn`, `Selection`, `Pagination`, `Input`, `MusicList`, `PlaylistBtn`, `extensionDetail`, `updateModal` |
| `--background-image`, `--background-image-*`, `--background-blur` | `none`, `center`, `cover`, `0` | `app.less`, `PlayDetail` (disabled in B1; kept as safe defaults) |
| `--ui-space-*`, `--ui-radius-*`, `--ui-surface-elevated`, `--ui-shadow-elevated` | Mapped to `--journal-space-*`, `--journal-radius-*`, `--journal-surface`, `--journal-shadow-overlay` | `MusicList/Header`, `PlaylistBtn`, `Aside`, `PreparationBadge` |

## Deliberately Preserved Non-Theme Variables

- `--color-lyric-unplay`, `--color-lyric-played`, `--color-lyric-shadow`, `--color-lyric-shadow-font-mode`, `--lrc-font-size`, `--line-gap`, `--line-extended-gap`: user-configurable desktop lyric rendering styles in `packages/view-lyric`.
- `--play-detail-lrc-font-size`: user-configurable PlayDetail lyric font size.
- Component-local layout vars (`--arrow-left`, `--origin-x`, `--width`, `--height`, `--min-width`, `--max-width`, `--max-height`, `--selection-width`, `--size`, `--content-width`, `--badge-color`, `--btn-font`, `--hr-color`, `--scrollbar-width-negative`, `--pcr-color`).
