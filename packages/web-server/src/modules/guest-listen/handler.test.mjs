import assert from 'node:assert/strict'
import test from 'node:test'
import * as implementation from './handler.mjs'

// The provider has no network, DB, filesystem or owner session. Extra fields must never cross the boundary.
const track = { name: '<Track>', singer: 'Artist', isLocal: false, meta: { source: 'public', privateKey: 'secret' } }
function fixture(enabled, audio = () => ({ bytes: Uint8Array.of(1, 2), type: 'audio/mpeg', headers: { 'set-cookie': 'secret' } })) {
  const calls = []
  const providers = [{ id: 'public', name: 'Public', async musicSearch(input) {
    calls.push(input)
    return { list: [track, { ...track, isLocal: true }, { ...track, meta: { source: 'webdav' } }] }
  }, async audio(item) {
    assert.equal(item, track)
    calls.push('audio')
    return audio()
  } }]
  const handle = implementation.createGuestHandler({ enabled, providers })
  return { calls, send: (path, method = 'GET') => handle(method, path) }
}
test('only an explicit boolean enables the guest handler', async () => {
  for (const flag of [undefined, false, 'true']) {
    const { send, calls } = fixture(flag)
    assert.equal((await send('/guest/platforms')).status, 404)
    assert.deepEqual(calls, [])
  }
})
test('projects public online tracks and only plays a server-issued selection', async () => {
  const { send, calls } = fixture(true)
  assert.deepEqual(await (await send('/guest/platforms')).json(), [{ id: 'public', name: 'Public' }])
  const songs = await (await send('/guest/search?source=public&q=hello')).json()
  assert.equal(songs.length, 1)
  assert.match(songs[0].play, /^\/guest\/audio\/[a-f0-9]{32}$/)
  assert.deepEqual(songs[0], { name: '<Track>', singer: 'Artist', play: songs[0].play })
  const audio = await send(songs[0].play)
  assert.equal(audio.status, 200)
  assert.equal(audio.headers.get('content-type'), 'audio/mpeg')
  assert.equal(audio.headers.get('set-cookie'), null)
  assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), Uint8Array.of(1, 2))
  assert.deepEqual(calls, [{ name: 'hello', page: 1, limit: 20 }, 'audio'])
  assert.equal((await fixture(true).send(songs[0].play)).status, 404)
})
test('refuses actions, unlisted sources, alternate targets and unissued media before provider dispatch', async () => {
  const { send, calls } = fixture(true)
  for (const [path, method] of [
    ['/guest/search?q=a&source=public', 'POST'], ['/guest/search?q=a&source=webdav'],
    ['/guest/search?q=a&source=public&url=x'], ['/guest/search?q=a&source=public&q=b'],
    ['/guest/audio/00000000000000000000000000000000'], ['/guest/audio/file:///tmp/demo'],
    ['/guest/search?q=https%3A%2F%2Fexample.invalid&source=public'], ['/proxyUrlToken'], ['/ipc/ah'],
    ['/guest/config'], ['/guest/extensions'], ['/guest/sync'], ['//example.invalid/guest/platforms'],
  ]) assert.ok((await send(path, method)).status >= 400, path)
  assert.deepEqual(calls, [])
})
test('provider errors, URLs and non-audio results cannot become a media response', async () => {
  for (const result of [() => { throw Error('private detail') }, () => ({ url: 'file:///secret' }), () => ({ bytes: Uint8Array.of(1), type: 'text/html' })]) {
    const { send } = fixture(true, result)
    const [song] = await (await send('/guest/search?q=test&source=public')).json()
    const response = await send(song.play)
    assert.equal(response.status, 502)
    assert.equal(await response.text(), '')
  }
})
test('binds an explicitly trusted platform to resource capabilities, never by source name alone', async () => {
  const seen = []
  const resources = { musicSearch: [{ id: 'public', name: 'Public', extensionId: 'metadata' }], musicUrl: [{ id: 'public', extensionId: 'player' }] }
  const make = allow => implementation.bindGuestProviders(resources, allow, async input => { seen.push(input); return { list: [track] } })
  const pin = { source: 'public', metadataId: 'metadata', playbackId: 'player', audio: async () => ({ bytes: Uint8Array.of(1), type: 'audio/mpeg' }) }
  assert.deepEqual(make([]), [])
  assert.deepEqual(make([{ ...pin, metadataId: 'unknown' }]), [])
  assert.deepEqual(make([{ ...pin, playbackId: 'unknown' }]), [])
  const handle = implementation.createGuestHandler({ enabled: true, providers: make([pin]) })
  assert.deepEqual(await (await handle('GET', '/guest/platforms')).json(), [{ id: 'public', name: 'Public' }])
  await handle('GET', '/guest/search?source=public&q=hello')
  assert.deepEqual(seen, [{ extensionId: 'metadata', source: 'public', name: 'hello', page: 1, limit: 20 }])
})

test('catalog details require a kind-matched issued handle, and project only public fields', async () => {
  const provider = { id: 'public', name: 'Public', musicSearch() {}, audio() {},
    charts: () => [{ id: 'private-catalog-id', name: '榜单' }],
    chartTracks(id, { signal }) { assert.equal(id, 'private-catalog-id'); assert.ok(signal); return { list: [track] } },
  }
  const handle = implementation.createGuestHandler({ enabled: true, providers: [provider] })
  const [chart] = await (await handle('GET', '/guest/charts?source=public')).json()
  assert.deepEqual(chart, { name: '榜单', detail: chart.detail })
  assert.match(chart.detail, /^\/guest\/charts\/[a-f0-9]{32}$/)
  assert.equal((await handle('GET', chart.detail.replace('charts', 'playlists'))).status, 404)
  const songs = await (await handle('GET', chart.detail, new AbortController().signal)).json()
  assert.equal(songs[0].name, track.name)
})
test('provider-work budget rejects the next dispatch without growing state per caller', async () => {
  const { send, calls } = fixture(true)
  for (let i = 0; i < 120; i++) assert.equal((await send('/guest/search?q=hi&source=public')).status, 200)
  assert.equal((await send('/guest/search?q=bye&source=public')).status, 429)
  assert.equal(calls.length, 120)
})
