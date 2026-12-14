import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { mediaTarget, publicAddress, readAudio } from './provider-network.mjs'
import * as provider from './provider.mjs'

test('accepts only public IPv4 and approved platform media origins', () => {
  for (const address of [
    '127.0.0.1',
    '10.0.0.1',
    '198.18.1.1',
    '192.0.2.1',
    '169.254.1.1',
    '224.1.1.1',
    '::1',
    '::ffff:127.0.0.1',
    '255.255.255.255',
  ])
    assert.equal(publicAddress(address), false)
  assert.equal(publicAddress('1.1.1.1'), true)
  for (const url of [
    'http://127.0.0.1/a',
    'https://evil.example/a',
    'https://kuwo.cn.other.example',
    'https://user@music.126.net',
    'https://music.126.net:444',
  ])
    assert.throws(() => mediaTarget(url, 'wy'))
  assert.equal(mediaTarget('https://m701.music.126.net/a', 'wy').hostname, 'm701.music.126.net')
})

test('verified isolated worker offers capabilities, never raw IPC, URLs or local tracks', async () => {
  const runtime = await provider.createGuestRuntime(resolve('build/server'))
  try {
    assert.ok(runtime.providers.length)
    for (const p of runtime.providers) {
      assert.deepEqual(
        Object.keys(p).sort(),
        ['id', 'name', 'audio', 'musicSearch', 'playlists', 'playlistTracks', 'charts', 'chartTracks'].sort()
      )
      await assert.rejects(p.audio({ meta: { source: p.id, musicId: '1' } }))
      await assert.rejects(p.playlistTracks('https://example.org'))
      await assert.rejects(p.chartTracks('123'))
      await assert.rejects(p.musicSearch({ name: 'https://example.org' }))
    }
  } finally {
    await runtime.close()
  }
})

test('media limits apply before accepting every response body and redirect', async (t) => {
  let status,
    headers,
    chunks,
    requests = 0
  t.mock.method(http, 'get', (_url, options) => {
    requests++
    assert.ok(options.signal instanceof AbortSignal)
    const req = new EventEmitter(),
      res = Readable.from(chunks)
    Object.assign(res, { statusCode: status, headers })
    queueMicrotask(() => req.emit('response', res))
    return req
  })
  const load = () => readAudio('http://m701.music.126.net/test', 'wy')
  status = 302
  headers = { location: 'http://127.0.0.1' }
  chunks = []
  await assert.rejects(load())
  assert.equal(requests, 1)
  requests = 0
  headers = { location: '/loop' }
  await assert.rejects(load())
  assert.equal(requests, 3)
  status = 200
  headers = { 'content-length': String(33 * 1024 * 1024) }
  await assert.rejects(load())
  headers = {}
  chunks = Array(33).fill(Buffer.alloc(1024 * 1024))
  await assert.rejects(load())
  chunks = [Buffer.from('<html>no audio</html>')]
  await assert.rejects(load())
})

test('invalid release paths never escape through startup errors', async () => {
  await assert.rejects(provider.createGuestRuntime(resolve('private-guest-path-fixture')), {
    message: 'Guest resource unavailable',
  })
})

test('already cancelled media never starts network I/O', async (t) => {
  const get = t.mock.method(http, 'get', () => {
    throw Error('unexpected network')
  })
  await assert.rejects(readAudio('http://m701.music.126.net/a', 'wy', AbortSignal.abort()))
  assert.equal(get.mock.callCount(), 0)
})

test('worker projects fixed-size track and catalog messages before serialization', async () => {
  const { projectResource } = await import('./provider-worker.mjs')
  const long = '字'.repeat(16000)
  const row = { name: long, singer: long, token: 'never-send', isLocal: false, meta: { source: 'kw', musicId: '12', path: long } }
  const data = projectResource('musicSearch', { list: Array(1000).fill(row) }, 'kw')
  assert.equal(data.list.length, 20)
  assert.equal(data.list[0].name.length, 256)
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 40000)
  assert.deepEqual(Object.keys(data.list[0].meta), ['source', 'musicId'])
  assert.equal(JSON.stringify(data).includes('never-send'), false)
  const rows = projectResource('topSongs', Array(1000).fill({ id: '9', name: long, pic: long }), 'kw')
  assert.equal(rows.length, 40)
  assert.equal(rows[0].name.length, 256)
})

test('tunnel budget refuses oversize chunks before forwarding either direction', async () => {
  const { byteLimit } = await import('./provider-network.mjs')
  for (const bytes of [512 * 1024, 4 * 1024 * 1024]) {
    const s = byteLimit(bytes)
    let count = 0
    s.on('data', (c) => (count += c.length))
    const stopped = new Promise((r) => s.once('error', r))
    s.write(Buffer.alloc(bytes))
    s.end(Buffer.alloc(1))
    await stopped
    assert.equal(count, bytes)
  }
})

test('resource gateway caps simultaneous sockets and declines CDN-only CONNECTs', async (t) => {
  const { resourceGateway } = await import('./provider-network.mjs')
  const { connect } = await import('node:net')
  const { once } = await import('node:events')
  const g = await resourceGateway('test-only')
  t.after(() => g.close())
  const open = async () => {
    const s = connect(g.port, '127.0.0.1')
    s.on('error', () => {})
    await once(s, 'connect')
    return s
  }
  const sock = await open()
  const end = once(sock, 'close')
  sock.write(
    'CONNECT m701.music.126.net:443 HTTP/1.1\r\nHost: m701.music.126.net\r\nProxy-Authorization: Basic ' +
      Buffer.from('guest:test-only').toString('base64') +
      '\r\n\r\n'
  )
  await end
  const holders = []
  try {
    for (let i = 0; i < 16; i++) holders.push(await open())
    const over = await open()
    await once(over, 'close')
  } finally {
    for (const s of holders) s.destroy()
  }
})

test('caller cancellation closes a real mid-stream response without waiting for its timeout', { timeout: 3000 }, async (t) => {
  const { once } = await import('node:events')
  let started, ended
  const firstChunk = new Promise((resolve) => (started = resolve)),
    socketClosed = new Promise((resolve) => (ended = resolve))
  const upstream = http.createServer((_req, res) => {
    res.on('close', ended)
    res.write('ID3')
    started()
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => {
    upstream.closeAllConnections()
    upstream.close()
  })
  const get = http.get.bind(http)
  t.mock.method(http, 'get', (_url, options) => get(`http://127.0.0.1:${upstream.address().port}/`, { signal: options.signal }))
  const client = new AbortController(),
    reading = readAudio('http://m701.music.126.net/a', 'wy', client.signal)
  await firstChunk
  client.abort()
  await assert.rejects(reading)
  await socketClosed
})

test('only a mandatory dependency with a proven non-public DNS answer cools down; retries coalesce and recover', async () => {
  const { dependencyGate } = await import('./provider-network.mjs')
  let calls = 0,
    time = 0,
    ip = '198.18.0.1'
  const gate = dependencyGate(
    async () => {
      calls++
      return [{ address: ip }]
    },
    () => time
  )
  assert.deepEqual(await Promise.all([gate('huibq'), gate('huibq')]), [false, false])
  assert.equal(calls, 1)
  assert.equal(await gate('fish'), true)
  assert.equal(await gate('qingliang'), true)
  assert.equal(calls, 1)
  time = 4999
  assert.equal(await gate('huibq'), false)
  assert.equal(calls, 1)
  time = 5000
  ip = '1.1.1.1'
  assert.equal(await gate('huibq'), true)
  assert.equal(calls, 2)
  const unsure = dependencyGate(async () => {
    throw Error('transient')
  })
  assert.equal(await unsure('huibq'), true)
})

test('unrelated authenticated tunnel failures cannot cool down any script', async () => {
  const { dependencyGate } = await import('./provider-network.mjs')
  let calls = 0,
    time = 0
  const gate = dependencyGate(
    async () => {
      calls++
      return [{ address: '1.1.1.1' }]
    },
    () => time
  )
  gate.recordBlocked('m-api.ceseet.me')
  assert.equal(await gate('fish'), true)
  assert.equal(await gate('huibq'), true)
  assert.equal(calls, 1)
  gate.recordBlocked('lxmusicapi.onrender.com')
  assert.equal(await gate('huibq'), false)
  assert.equal(await gate('qingliang'), true)
  assert.equal(calls, 1)
  time = 5000
  assert.equal(await gate('huibq'), true)
  assert.equal(calls, 2)
})
