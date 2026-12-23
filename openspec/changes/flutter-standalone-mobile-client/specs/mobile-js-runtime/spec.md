## ADDED Requirements

### Requirement: Standalone QuickJS engine without Node.js runtime
The mobile application SHALL execute bundled JavaScript metadata providers and LX audio source scripts inside an embedded, JIT-less QuickJS runtime driven directly from Dart, without bundling Node.js (`libnode.so`) or requiring any remote backend server.

#### Scenario: Cold start initializes runtime on Android and iOS
- **WHEN** the mobile app launches in offline or standalone mode on Android or iOS
- **THEN** the Dart runtime initializes QuickJS in a background worker without blocking the UI thread and without starting a Node.js process

#### Scenario: JIT-less execution complies with iOS constraints
- **WHEN** JavaScript source scripts execute on iOS physical devices
- **THEN** QuickJS executes strictly in interpreter mode without requiring writable-executable JIT memory pages

### Requirement: Complete host API bridge for bundled metadata and LX scripts
The QuickJS host layer SHALL expose the complete set of host primitives required by `providerBundle.js` and `isolate-preload.js`, including HTTP requests, cryptographic primitives (`md5`, `sha1`, `sha256`, `sha512`, `randomBytes`, AES `CBC_128_PKCS7Padding`/`ECB_128_NoPadding`, RSA `RSA_PKCS1_OAEP_PADDING`/`RSA_NO_PADDING`), zlib (`deflate`, `inflate`, `gzip`, `gunzip`), character encoding conversion (`iconv` including `gbk`/`gb18030`/`utf-8`), and managed timers.

#### Scenario: Online catalog executes search and lyric retrieval via host bridge
- **WHEN** the mobile app invokes `musicSearch`, `topSongs`, `songlist`, or `musicLyric` on `providerBundle.js`
- **THEN** the QuickJS host fulfills outbound HTTP, crypto, zlib, and iconv calls from Dart and returns normalized results matching the desktop/web catalog schema

#### Scenario: LX source script initializes and resolves track URL
- **WHEN** a bundled LX source script from `manifest.json` is loaded with `isolate-preload.js`
- **THEN** the sandbox completes `setupEnv` and `inited` handshakes, reports its supported platforms and qualities, and resolves playable track URLs via `getMusicUrl`

### Requirement: Per-script isolation, integrity verification, and fault containment
Each LX source script SHALL execute in an isolated QuickJS context with SHA-256 integrity verification against `manifest.json`, timer quota enforcement, and execution timeouts so that a faulty or slow script cannot crash the app or block other sources.

#### Scenario: Single source script throws or hangs
- **WHEN** one LX source script throws an uncaught exception, exceeds the execution timeout, or hits the timer limit
- **THEN** only that source sandbox fails or is recycled, its timers are cleaned up, and all other source sandboxes and the UI remain responsive

#### Scenario: Asset integrity mismatch rejects tampered script
- **WHEN** a bundled source script fails SHA-256 verification against `manifest.json`
- **THEN** the runtime skips loading that script and records a diagnostic warning without crashing startup
