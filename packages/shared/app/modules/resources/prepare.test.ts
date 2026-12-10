import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createAudioScheduler, type PrepareRequest } from './prepare.ts'

const track = (id: string, source = 'ext') => ({ id, isLocal: false, meta: { source, musicId: id } }) as AnyListen.Music.MusicInfo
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
