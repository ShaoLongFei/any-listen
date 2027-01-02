import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createAudioScheduler, type PrepareRequest } from './prepare.ts'

const track = (id: string, source = 'ext') => ({ id, meta: { source, musicId: id } }) as Koda.Music.MusicInfo
const media = (completed = Promise.resolve()) => ({ url: '/partial', quality: '128k', completed })

test('shared queue and chart ownership, growing playback, quality and session isolation', async () => {
  const downloads: PrepareRequest[] = []
  let finish!: () => void
  const completed = new Promise<void>((resolve) => { finish = resolve })
  const scheduler = createAudioScheduler(async (request) => { downloads.push(request); return media(completed) })
  const song = track('one')
  scheduler.set('tab1', 'queue', [song], '128k')
  scheduler.set('tab1', 'chart:a', [song], '128k')
  scheduler.set('tab2', 'chart:a', [song], '128k')
  await setImmediate()
  assert.equal(downloads.length, 2)
  scheduler.set('tab1', 'chart:a', [], '128k')
  assert.equal(downloads[0].signal.aborted, false)
  assert.equal(scheduler.status('tab1', song, '128k'), 'buffering')
  assert.equal(scheduler.status('tab1', track('one', 'other'), '128k'), 'idle')
  assert.equal(scheduler.status('tab1', song, '320k'), 'idle')
  assert.equal(scheduler.status('tab3', song, '128k'), 'idle')
  assert.equal((await scheduler.play('tab1', song, '128k')).isFromCache, false)
  assert.equal(downloads.length, 2)
  scheduler.release('tab2')
  assert.equal(downloads[1].signal.aborted, true)
  finish()
  await setImmediate()
  assert.equal(scheduler.status('tab1', song, '128k'), 'ready')
  assert.equal(scheduler.status('tab2', song, '128k'), 'idle')
})

test('foreground playback survives owner release until its promise settles', async () => {
  let finish!: () => void
  const completed = new Promise<void>((resolve) => { finish = resolve })
  let aborted = false
  let started!: () => void
  const startedPromise = new Promise<void>((resolve) => { started = resolve })
  const scheduler = createAudioScheduler(async ({ signal }) => {
    started()
    signal.addEventListener('abort', () => { aborted = true })
    return media(completed)
  })
  const song = track('foreground')
  const playing = scheduler.play('tab', song, '128k')
  await startedPromise
  scheduler.release('tab')
  assert.equal(aborted, false)
  finish()
  await playing
  assert.equal(aborted, true)
})

test('global dispatch orders queue before playlist and chart across clients and replaces owner tracks', async () => {
  const order: string[] = []
  const scheduler = createAudioScheduler(async (request) => { order.push(request.musicInfo.id); return media() })
  scheduler.set('b', 'chart:a', [track('obsolete')], '128k')
  scheduler.set('b', 'chart:a', [track('chart')], '128k')
  scheduler.set('a', 'playlist:a', [track('playlist')], '128k')
  scheduler.set('b', 'queue', [track('queue')], '128k')
  await setImmediate()
  assert.deepEqual(order, ['queue', 'playlist', 'chart'])
  assert.equal(scheduler.status('b', track('obsolete'), '128k'), 'idle')
})

test('playing a partial download retains it after queue advances until the next track starts', async () => {
  const signals: AbortSignal[] = []
  const scheduler = createAudioScheduler(async ({ signal }) => {
    signals.push(signal)
    return media(new Promise<void>(() => {}))
  })
  const first = track('first'), next = track('next')
  scheduler.set('tab', 'queue', [first], '128k')
  await setImmediate()
  await scheduler.play('tab', first, '128k')
  scheduler.set('tab', 'queue', [next], '128k')
  assert.equal(signals[0].aborted, false)
  await scheduler.play('tab', next, '128k')
  assert.equal(signals[0].aborted, true)
  scheduler.release('tab')
})

test('playlist priority stays ahead of global chart scan even beyond index 10', async () => {
  const order: string[] = []
  const scheduler = createAudioScheduler(async (request) => {
    order.push(request.musicInfo.id)
    return media()
  })
  const playlistTracks = Array.from({ length: 12 }, (_, i) => track(`p${i}`))
  scheduler.set('tab', 'chart:a', [track('chart-first')], '128k')
  scheduler.set('tab', 'playlist:square', playlistTracks, '128k')
  await setImmediate()
  assert.equal(order[0], 'p0')
  assert.ok(order.indexOf('p11') < order.indexOf('chart-first'))
})

test('featured chart owner prioritizes ahead of generic chart list and background chart scan', async () => {
  const order: string[] = []
  const scheduler = createAudioScheduler(async (request) => {
    order.push(request.musicInfo.id)
    return media()
  })
  scheduler.set('tab', 'chart:global', [track('global-chart')], '128k')
  scheduler.set('tab', 'playlist:chart-list', [track('list-chart')], '128k')
  scheduler.set('tab', 'playlist:chart-featured:8888', [track('featured-8888')], '128k')
  scheduler.set('tab', 'queue', [track('queue-next')], '128k')
  await setImmediate()
  assert.deepEqual(order, ['queue-next', 'featured-8888', 'list-chart', 'global-chart'])
})

test('graceMs preserves in-progress buffering download across brief owner transition and peek exposes ready URL', async () => {
  let aborted = false
  let finish!: () => void
  const completed = new Promise<void>((resolve) => { finish = resolve })
  const scheduler = createAudioScheduler(async ({ signal }) => {
    signal.addEventListener('abort', () => { aborted = true })
    return media(completed)
  }, undefined, undefined, undefined, 40)
  const song = track('grace-track')
  scheduler.set('tab', 'playlist:square', [song], '128k')
  await setImmediate()
  assert.equal(scheduler.peek('tab', song, '128k'), '/partial')
  // Unmounting square page releases owner briefly while transitioning to detail page
  scheduler.set('tab', 'playlist:square', [], '128k')
  assert.equal(aborted, false)
  // Re-claiming within graceMs keeps the same in-progress download alive
  scheduler.set('tab', 'playlist', [song], '128k')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(aborted, false)
  assert.equal(scheduler.peek('tab', song, '128k'), '/partial')
  // Dropping all owners without re-claiming aborts after graceMs elapses
  scheduler.set('tab', 'playlist', [], '128k')
  assert.equal(aborted, false)
  await new Promise((r) => setTimeout(r, 70))
  assert.equal(aborted, true)
  finish()
})

test('peek retains buffering queue download across queue advance and pin protects against concurrent setAudioPrefetch', async () => {
  let aborted = false
  let finish!: () => void
  const completed = new Promise<void>((resolve) => { finish = resolve })
  const scheduler = createAudioScheduler(async ({ signal }) => {
    signal.addEventListener('abort', () => { aborted = true })
    return media(completed)
  }, undefined, undefined, undefined, 50)

  const songB = track('track-b')
  const songC = track('track-c')
  scheduler.set('tab', 'queue', [songB], '128k')
  await setImmediate()

  // Client peeks buffering URL for standby prewarm -> marks retainsGrace
  assert.equal(scheduler.peek('tab', songB, '128k'), '/partial')
  // Queue shifts to Track C BEFORE foreground play() arrives
  scheduler.set('tab', 'queue', [songC], '128k')
  assert.equal(aborted, false)

  // Now test pin() with graceMs = 0 (simulating sessionMusicUrl awaiting async DB lookup before scheduler.play)
  let pinAborted = false
  const zeroGraceScheduler = createAudioScheduler(async ({ signal }) => {
    signal.addEventListener('abort', () => { pinAborted = true })
    return media(completed)
  }, undefined, undefined, undefined, 0)
  zeroGraceScheduler.set('tab', 'queue', [songB], '128k')
  await setImmediate()

  const unpin = zeroGraceScheduler.pin('tab', songB, '128k')
  // Concurrent setAudioPrefetch('queue', [songC]) must NOT abort pinned buffering task
  zeroGraceScheduler.set('tab', 'queue', [songC], '128k')
  assert.equal(pinAborted, false)
  // Foreground play takes over cleanly
  await zeroGraceScheduler.play('tab', songB, '128k')
  unpin()
  assert.equal(pinAborted, false)
  finish()
})
