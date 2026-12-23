## ADDED Requirements

### Requirement: B1 Journal visual design system fidelity
The Flutter mobile UI SHALL implement the canonical B1「唱片月刊」design tokens from `packages/shared/theme/journal-tokens.css`, including warm paper surfaces (`#FAF6ED`, `#F1EADF`, `#FFFBF4`, `#EADBD5`), ink hierarchy (`#322D29`, `#71645C`, `#D9CFC1`), burgundy accent (`#883449`), serif display headings paired with sans-serif body typography, and tabular numeric timecodes.

#### Scenario: All primary screens adhere to B1 Journal tokens
- **WHEN** the user navigates across Discover, Search, Library, Play Detail, and Settings screens
- **THEN** all backgrounds, cards, dividers, typography, and active accents render using centralized B1 `ThemeData` tokens with proper safe-area and notch insets on Android and iOS

### Requirement: Core mobile navigation and music discovery workflows
The mobile UI SHALL provide smooth native scrolling and navigation across four bottom tabs — Discover (发现, featuring a top search bar, curated recommended songlists, and curated chart previews), Charts (榜单), Songlists (歌单, with category tags and pagination), and Favorites (收藏, featuring liked music, history, and custom playlists) — with Settings accessible from the top-left header button and cover images fetched with browser-compatible CDN headers.

#### Scenario: User searches from Discover top bar and plays a track in one tap
- **WHEN** a user taps the top search bar on Discover, enters a query, switches platforms, and taps a track row
- **THEN** the track begins resolving and playing immediately, updates the floating mini-player bar, and displays resolution/buffering status without freezing list scrolling

### Requirement: Interactive mini-player, full-screen play detail, and synchronized lyrics
The mobile UI SHALL display a persistent bottom mini-player bar when a track is loaded, expand smoothly via tap or swipe-up gesture into a full-screen Play Detail sheet featuring cover art, seekable progress bar, playback mode controls, synchronized scrolling lyrics with tap-to-seek, and a play queue drawer.

#### Scenario: Synchronized lyrics follow playback and support tap-to-seek
- **WHEN** the user views the lyric panel in Play Detail while a track is playing
- **THEN** the active lyric line highlights and auto-scrolls in sync with playback position, and tapping a lyric line seeks playback to that timestamp

#### Scenario: System back gesture dismisses overlays before exiting
- **WHEN** the user triggers the Android system back gesture or iOS edge-swipe while the Play Detail sheet, queue drawer, or modal dialog is open
- **THEN** the top-most overlay closes smoothly without exiting the application or interrupting audio playback
