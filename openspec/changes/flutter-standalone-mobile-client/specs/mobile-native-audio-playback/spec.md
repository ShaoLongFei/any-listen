## ADDED Requirements

### Requirement: Native audio engine for Android and iOS
The mobile application SHALL play audio through native platform audio pipelines (`Media3/ExoPlayer` on Android and `AVPlayer` on iOS via `just_audio` + `audio_service`) rather than HTML5 `<audio>` inside a WebView.

#### Scenario: Continuous background playback after screen lock or app switch
- **WHEN** a track is playing and the user switches to another app or locks the device screen on Android or iOS
- **THEN** audio playback continues uninterrupted and automatically advances to the next track in the queue when the current track finishes

### Requirement: System media session, lock screen, and hardware controls
The playback service SHALL publish live track metadata (title, artist, album, artwork), playback state, duration, and seek position to the OS media session (`MediaSession` on Android, `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter` on iOS) and respond to external control events.

#### Scenario: Lock screen and Bluetooth media controls operate the player
- **WHEN** the user triggers play, pause, next track, previous track, or progress scrubbing from the notification shade, lock screen, Control Center, or Bluetooth headset
- **THEN** the playback service executes the action immediately and updates both the OS media controls and the in-app UI state

### Requirement: Audio focus and interruption handling
The playback service SHALL configure native audio session and focus policies so playback gracefully yields to higher-priority system audio interruptions and headphone disconnections.

#### Scenario: Phone call or competing media interrupts playback
- **WHEN** an incoming phone call or another audio app takes audio focus
- **THEN** playback pauses or ducks according to system focus rules and resumes cleanly when transient interruption ends

#### Scenario: Audio output device disconnects
- **WHEN** wired headphones or Bluetooth audio output disconnects during playback
- **THEN** the playback service immediately pauses playback to prevent unintended speaker output
