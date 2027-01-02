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
