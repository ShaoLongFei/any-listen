import assert from 'node:assert/strict'
import test from 'node:test'

import { LyricWindowSnapshotEmitter } from '../../../../view-main/src/modules/lyric/windowSnapshotCore.ts'
import {
  LyricSnapshotConsumer,
  interpolateSnapshotTimeMs,
} from './snapshotSync.ts'

const makeSnapshot = (
  rev: number,
  overrides: Partial<Koda.DesktopLyric.LyricWindowSnapshot> = {}
): Koda.DesktopLyric.LyricWindowSnapshot => ({
  rev,
  trackSummary: {
    id: 'wy:1',
    name: 'Song A',
    singer: 'Artist A',
    albumName: 'Album A',
    durationMs: 200_000,
    coverUrl: 'https://img/a.jpg',
  },
  lyric: {
    lyric: '[00:00.00]Hello\n[00:10.00]World',
    tlyric: null,
    rlyric: null,
    awlyric: null,
  },
  playbackStatus: 'playing',
  anchorTimeMs: 10_000,
  updatedAtMs: 1_000_000,
  playbackRate: 1,
  offsetMs: 0,
  ...overrides,
})

test('LyricSnapshotConsumer drops stale, duplicate, and invalid rev packets monotonically', () => {
  const consumer = new LyricSnapshotConsumer()

  const badZero = consumer.apply(makeSnapshot(0), 1_000_100)
  assert.equal(badZero.accepted, false)
  assert.equal(badZero.reason, 'invalid_rev')

  const badNaN = consumer.apply(makeSnapshot(Number.NaN), 1_000_100)
  assert.equal(badNaN.accepted, false)
  assert.equal(badNaN.reason, 'invalid_rev')

  const first = consumer.apply(makeSnapshot(5, { anchorTimeMs: 15_000 }), 1_000_250)
  assert.equal(first.accepted, true)
  assert.equal(first.trackChanged, true)
  assert.equal(first.lyricChanged, true)
  assert.equal(first.interpolatedTimeMs, 15_250)
  assert.equal(consumer.rev, 5)

  // Duplicate rev is dropped
  const dup = consumer.apply(makeSnapshot(5, { anchorTimeMs: 0 }), 1_000_500)
  assert.equal(dup.accepted, false)
  assert.equal(dup.reason, 'stale_rev')

  // Out-of-order lower rev is dropped
  const stale = consumer.apply(makeSnapshot(3, { anchorTimeMs: 5_000 }), 1_000_500)
  assert.equal(stale.accepted, false)
  assert.equal(stale.reason, 'stale_rev')
  assert.equal(consumer.rev, 5)

  // Higher rev accepted with accurate semantic diffs (same track/lyric, offset changed)
  const next = consumer.apply(
    makeSnapshot(6, { anchorTimeMs: 20_000, updatedAtMs: 1_005_000, offsetMs: -250 }),
    1_005_400
  )
  assert.equal(next.accepted, true)
  assert.equal(next.trackChanged, false)
  assert.equal(next.lyricChanged, false)
  assert.equal(next.offsetChanged, true)
  assert.equal(next.rateChanged, false)
  assert.equal(next.interpolatedTimeMs, 20_400)
})

test('interpolateSnapshotTimeMs scales by playbackRate when playing, clamps to duration, and freezes when paused', () => {
  const playingFast = makeSnapshot(1, {
    playbackStatus: 'playing',
    anchorTimeMs: 10_000,
    updatedAtMs: 5_000,
    playbackRate: 1.5,
  })
  assert.equal(interpolateSnapshotTimeMs(playingFast, 7_000), 13_000)

  // Clamps to durationMs (200_000)
  assert.equal(interpolateSnapshotTimeMs(playingFast, 500_000), 200_000)

  // Paused freezes at exact anchorTimeMs regardless of wall-clock elapsed time
  const paused = makeSnapshot(2, {
    playbackStatus: 'paused',
    anchorTimeMs: 42_500,
    updatedAtMs: 5_000,
    playbackRate: 2,
  })
  assert.equal(interpolateSnapshotTimeMs(paused, 99_000), 42_500)

  // Reset restores consumer to rev 0 so fresh session snapshots are accepted
  const consumer = new LyricSnapshotConsumer()
  assert.equal(consumer.apply(makeSnapshot(10)).accepted, true)
  consumer.reset()
  assert.equal(consumer.rev, 0)
  assert.equal(consumer.apply(makeSnapshot(1)).accepted, true)
})

test('rebuilding view-main LyricWindowSnapshotEmitter after reload is immediately accepted by unreset view-lyric consumer', () => {
  const consumer = new LyricSnapshotConsumer()
  let wallClockMs = 1_770_000_000_000

  const makeEmitter = (trackId: string, timeSec: number) =>
    new LyricWindowSnapshotEmitter({
      getPlayerState: () => ({
        musicInfo: {
          id: trackId,
          pic: null,
          lrc: `[00:00.00]${trackId}`,
          tlrc: null,
          rlrc: null,
          awlrc: null,
          rawlrc: null,
          name: trackId,
          singer: 'Artist',
          album: 'Album',
          collect: false,
        },
        progress: { nowPlayTime: timeSec, maxPlayTime: 180 },
        playbackRate: 1,
      }),
      getLyricOffsetMs: () => 0,
      getCurrentTimeSec: () => timeSec,
      now: () => wallClockMs,
      dispatch: () => {},
    })

  // Session 1 emits several snapshots (including rapid same-ms updates)
  const session1 = makeEmitter('wy:before-reload', 12)
  session1.setPlaybackStatus('playing')
  const s1a = session1.emit()
  const s1b = session1.emit()
  assert.equal(consumer.apply(s1a, wallClockMs).accepted, true)
  assert.equal(consumer.apply(s1b, wallClockMs).accepted, true)

  // view-main reloads 5ms later (brand-new emitter instance), while view-lyric consumer was NOT reset
  wallClockMs += 5
  const session2 = makeEmitter('wy:after-reload', 25)
  session2.setPlaybackStatus('playing')
  const s2a = session2.emit()

  const accepted = consumer.apply(s2a, wallClockMs)
  assert.equal(accepted.accepted, true)
  assert.equal(accepted.trackChanged, true)
  assert.equal(accepted.snapshot.trackSummary?.id, 'wy:after-reload')

  // Late/out-of-order packet from session 1 is still strictly dropped
  const lateS1 = consumer.apply(s1a, wallClockMs)
  assert.equal(lateS1.accepted, false)
  assert.equal(lateS1.reason, 'stale_rev')
})

test('LyricSnapshotConsumer detects equal-length edits past char 64 and in extended lyrics, and distinguishes continuous updates from seeks', () => {
  const consumer = new LyricSnapshotConsumer()
  const prefix = `[00:00.00]${'a'.repeat(80)}\n`

  const first = consumer.apply(
    makeSnapshot(1, {
      playbackStatus: 'playing',
      anchorTimeMs: 10_000,
      updatedAtMs: 1_000_000,
      lyric: {
        lyric: `${prefix}[00:10.00]Original`,
        tlyric: '[00:10.00]翻译甲',
        rlyric: null,
        awlyric: null,
      },
    }),
    1_000_000
  )
  assert.equal(first.accepted, true)
  assert.equal(first.lyricChanged, true)
  assert.equal(first.timeJumped, true)

  // Cosmetic mid-playback snapshot (e.g. picUpdated 5s later with continuous anchor) must NOT flag timeJumped or lyricChanged
  const cosmetic = consumer.apply(
    makeSnapshot(2, {
      playbackStatus: 'playing',
      anchorTimeMs: 15_020,
      updatedAtMs: 1_005_000,
      trackSummary: {
        id: 'wy:1',
        name: 'Song A',
        singer: 'Artist A',
        albumName: 'Album A',
        durationMs: 200_000,
        coverUrl: 'https://img/a-hd.jpg',
      },
      lyric: {
        lyric: `${prefix}[00:10.00]Original`,
        tlyric: '[00:10.00]翻译甲',
        rlyric: null,
        awlyric: null,
      },
    }),
    1_005_000
  )
  assert.equal(cosmetic.accepted, true)
  assert.equal(cosmetic.lyricChanged, false)
  assert.equal(cosmetic.timeJumped, false)

  // Seek while playing (jump +3000ms) flags timeJumped = true
  const seeked = consumer.apply(
    makeSnapshot(3, {
      playbackStatus: 'playing',
      anchorTimeMs: 19_000,
      updatedAtMs: 1_006_000,
      lyric: {
        lyric: `${prefix}[00:10.00]Original`,
        tlyric: '[00:10.00]翻译甲',
        rlyric: null,
        awlyric: null,
      },
    }),
    1_006_000
  )
  assert.equal(seeked.accepted, true)
  assert.equal(seeked.timeJumped, true)

  // Equal-length edit past char 64 must be detected as lyricChanged = true
  const editedMain = consumer.apply(
    makeSnapshot(4, {
      playbackStatus: 'playing',
      anchorTimeMs: 20_000,
      updatedAtMs: 1_007_000,
      lyric: {
        lyric: `${prefix}[00:10.00]Modified`,
        tlyric: '[00:10.00]翻译甲',
        rlyric: null,
        awlyric: null,
      },
    }),
    1_007_000
  )
  assert.equal(editedMain.accepted, true)
  assert.equal(editedMain.lyricChanged, true)

  // Equal-length edit in tlyric only must also be detected as lyricChanged = true
  const editedTrans = consumer.apply(
    makeSnapshot(5, {
      playbackStatus: 'playing',
      anchorTimeMs: 21_000,
      updatedAtMs: 1_008_000,
      lyric: {
        lyric: `${prefix}[00:10.00]Modified`,
        tlyric: '[00:10.00]翻译乙',
        rlyric: null,
        awlyric: null,
      },
    }),
    1_008_000
  )
  assert.equal(editedTrans.accepted, true)
  assert.equal(editedTrans.lyricChanged, true)
})
