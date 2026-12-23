## ADDED Requirements

### Requirement: Multi-source scoring and bounded concurrent racing
The mobile engine SHALL rank eligible LX sources per `(sourceId, platform, quality)` using historical success rate, first-byte latency, and failure/stall metrics with bounded exploration, and SHALL race at most 3 candidate sources concurrently per playback or prefetch request.

#### Scenario: First valid candidate wins and losers are cancelled
- **WHEN** playback requests a track URL across multiple eligible sources
- **THEN** the racing coordinator launches up to 3 candidates, accepts the first stream passing audio validation, and immediately cancels all remaining in-flight candidate requests

#### Scenario: Invalid or stub audio response is rejected
- **WHEN** a candidate returns non-audio MIME, unrecognized media header bytes (not `fLaC`, `OggS`, `ftyp`, `RIFF+WAVE`, or MP3/ID3), or a content length below the minimum expected byte floor for tracks 45 seconds or longer
- **THEN** the racing coordinator rejects that candidate, penalizes its source score, and continues racing remaining candidates

### Requirement: Local streaming cache proxy and queue prefetch
The mobile engine SHALL cache downloaded audio streams locally with Range (`206 Partial Content`) support, deduplicate concurrent downloads of the same track/quality, prefetch upcoming queue tracks (`N+1`, `N+2`) at lower priority than foreground playback, and enforce a configurable LRU disk quota.

#### Scenario: Playback streams while caching and supports seeking
- **WHEN** a user plays an uncached track and seeks forward or backward
- **THEN** the local loopback Range proxy serves buffered bytes immediately while continuing background download without restarting from zero when already buffered

#### Scenario: Already cached track plays offline without network requests
- **WHEN** a user plays a track whose complete file exists in local cache and the device has no network connectivity
- **THEN** the player opens the cached file directly without triggering source racing or network requests

#### Scenario: Cache exceeds configured disk quota
- **WHEN** total cached audio files exceed the user's configured maximum cache size
- **THEN** the cache store evicts least-recently-used unpinned cache entries while preserving the currently playing track

### Requirement: Offline SQLite persistence for user library and state
The mobile application SHALL store all user playlists, favorites, play queue, playback history, cached/edited lyrics, source scores, and preferences in a local SQLite database with WAL mode enabled, operating independently of any remote server.

#### Scenario: User library and playback queue survive app restart
- **WHEN** a user creates playlists, favorites tracks, modifies the play queue, and force-closes the app
- **THEN** reopening the app restores all playlists, favorites, queue items, and last playback position from local SQLite
