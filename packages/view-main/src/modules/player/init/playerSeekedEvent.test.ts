import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { playerEvent } from '../store/event.ts'

test('playerEvent exposes playerSeeked event for decoupling audio deck seeked listener from startup registration', async () => {
  let seekedCount = 0
  const eventBus = playerEvent as unknown as {
    on: (name: string, fn: () => void) => () => void
    playerSeeked?: () => void
  }

  assert.equal(typeof eventBus.playerSeeked, 'function', 'playerEvent.playerSeeked() must exist')
  const received = new Promise<void>((resolve) => {
    const off = eventBus.on('playerSeeked', () => {
      seekedCount += 1
      off()
      resolve()
    })
  })
  eventBus.playerSeeked()
  await received
  assert.equal(seekedCount, 1)
})

test('registerLocalPlayerAction does not subscribe to raw audio deck events before createAudio()', async () => {
  const remoteActionSource = await readFile(new URL('../store/playerRemoteAction.ts', import.meta.url), 'utf8')
  const playerEventInitSource = await readFile(new URL('./playerEvent.ts', import.meta.url), 'utf8')

  assert.doesNotMatch(
    remoteActionSource,
    /from\s+['"]@\/plugins\/player['"]/,
    'playerRemoteAction.ts runs during settingEvent.inited before createAudio() and must not bind raw deck listeners from @/plugins/player'
  )
  assert.match(
    remoteActionSource,
    /playerEvent\.on\(\s*['"]playerSeeked['"]/,
    'playerRemoteAction.ts should subscribe to playerEvent.on("playerSeeked", ...)'
  )
  assert.match(
    playerEventInitSource,
    /\bonSeeked\(/,
    'init/playerEvent.ts should bridge raw onSeeked() inside onPlayerCreated()'
  )
  assert.match(
    playerEventInitSource,
    /playerEvent\.playerSeeked\(\)/,
    'init/playerEvent.ts should emit playerEvent.playerSeeked() when the deck fires seeked'
  )
})

test('init/index.ts guards re-init idempotency and registers initPreloadNextMusic before initPlayStatus', async () => {
  const initIndexSource = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
  const playStatusSource = await readFile(new URL('./playStatus.ts', import.meta.url), 'utf8')

  assert.match(initIndexSource, /if \(modulesInitialized\) return/, 'initPlayer() must guard against duplicate module init on reconnect')
  const preloadPos = initIndexSource.indexOf('initPreloadNextMusic()')
  const statusPos = initIndexSource.indexOf('initPlayStatus()')
  assert.ok(preloadPos > 0 && statusPos > 0 && preloadPos < statusPos, 'initPreloadNextMusic() must be registered before initPlayStatus()')
  assert.match(
    playStatusSource,
    /completeCrossfadeIfActive\(\)\s*playbackDriver\.dispatch\(\{ type: 'AUDIO_ENDED' \}\)/,
    'playStatus playerEnded handler must defensively call completeCrossfadeIfActive() before AUDIO_ENDED'
  )
})

test('mediaSessionInfo.ts normalizes cover URL, avoids artwork flicker/stale overwrite, and catches emptyAudio.play()', async () => {
  const src = await readFile(new URL('./mediaSessionInfo.ts', import.meta.url), 'utf8')
  assert.match(src, /normalizeCoverUrl\(playerState\.musicInfo\.pic\)/, 'must normalize cover URL before buildUrl')
  assert.match(src, /resolvedUrl === verifiedPicUrl/, 'must reuse verified artwork synchronously without clearing to []')
  assert.match(src, /playerState\.musicInfo\.id !== latestTextMeta\.trackId/, 'must guard async checkPicUrl callback against stale track and use latestTextMeta')
  assert.match(src, /emptyAudio\s*\.play\(\)\s*\.catch\(\(\) => \{\}\)\s*\.finally\(/, 'must catch emptyAudio.play() rejections before finally')
})

test('watchList.ts does not auto-start playback when active track is deleted while paused', async () => {
  const src = await readFile(new URL('./watchList.ts', import.meta.url), 'utf8')
  assert.match(
    src,
    /if \(index < 0 && playerState\.playMusicInfo\) \{\s*if \(playerState\.playing\) \{\s*void skipNext\(true\)/,
    'playListMusicChanged must check playerState.playing before calling skipNext(true)'
  )
  assert.match(
    src,
    /listMusicRemovedBefore[\s\S]*if \(playerState\.playing\) \{\s*void skipNext\(true\)/,
    'listMusicRemovedBefore must check playerState.playing before calling skipNext(true)'
  )
})
