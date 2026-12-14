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

test('Fake-IP policy checks every system answer even on a warm cache', async () => {
  const { createAddressResolver } = await import('./provider-network.mjs')
  let ips = ['198.18.0.1', '198.19.255.255'],
    fresh = ['9.9.9.9'],
    calls = 0,
    time = 0
  const rows = (list) => list.map((address) => ({ address, ttl: 3 }))
  const io = {
    system: async () => rows(ips),
    trusted: async () => {
      calls++
      return rows(fresh)
    },
    now: () => time,
  }
  const host = 'm701.music.126.net'
  await assert.rejects(createAddressResolver([], io)(host))
  for (const bad of [['127.0.0.1'], ['example.org'], ['1.1.1.1:53'], ['198.19.0.2'], '1.1.1.1'])
    assert.throws(() => createAddressResolver(bad, io))
  const address = createAddressResolver(['1.1.1.1'], io)
  assert.equal(await address(host), '9.9.9.9')
  fresh = ['8.8.8.8']
  time = 2999
  assert.equal(await address(host), '9.9.9.9')
  for (const bad of [[], ['10.0.0.1'], ['198.19.0.1', '8.8.8.8'], ['198.19.0.1', '::1'], ['9.9.9.9', '169.254.1.2']]) {
    ips = bad
    await assert.rejects(address(host))
  }
  ips = ['8.8.4.4', '2::1']
  await assert.rejects(address(host))
  ips = ['8.8.4.4', '2606:4700:4700::1111']
  assert.equal(await address(host), '8.8.4.4')
  assert.equal(calls, 1)
  ips = ['198.19.1.2']
  time = 3000
  fresh = ['8.8.8.8', '127.0.0.1']
  await assert.rejects(address(host))
  fresh = ['8.8.8.8']
  assert.equal(await address(host), '8.8.8.8')
  assert.equal(calls, 3)
})

test('trusted HTTPS DNS pins bootstrap IP but authenticates the supplier name and checks the DNS envelope', async (t) => {
  const { createAddressResolver } = await import('./provider-network.mjs')
  const { default: https } = await import('node:https')
  const host = 'music.163.com',
    target = 'cdn.example.net.'
  const valid = {
    Status: 0,
    TC: false,
    Question: { name: host + '.', type: 1 },
    Answer: [
      { name: host + '.', type: 5, TTL: 0, data: target },
      { name: target, type: 1, TTL: 90, data: '8.8.4.4' },
    ],
  }
  let body = valid,
    status = 200,
    requests = 0
  t.mock.method(https, 'get', (url, options) => {
    requests++
    assert.equal(url.hostname, 'dns.alidns.com')
    assert.equal(options.servername, url.hostname)
    assert.equal(options.rejectUnauthorized, true)
    options.lookup(url.hostname, {}, (err, ip) => {
      assert.ifError(err)
      assert.equal(ip, '223.5.5.5')
    })
    assert.equal(url.searchParams.get('name'), host)
    const req = new EventEmitter(),
      res = Readable.from([Buffer.from(JSON.stringify(body))])
    Object.assign(res, { statusCode: status, headers: {} })
    queueMicrotask(() => req.emit('response', res))
    return req
  })
  const addr = createAddressResolver(['223.5.5.5'], { system: async () => [{ address: '198.18.1.2' }] })
  assert.equal(await addr(host), '8.8.4.4')
  assert.equal(await addr(host), '8.8.4.4')
  assert.equal(requests, 2) // TTL on the alias bounds the cache too.
  for (body of [
    { ...valid, Status: 2 },
    { ...valid, TC: true },
    { ...valid, Question: [] },
    { ...valid, Answer: [valid.Answer[1]] },
    { ...valid, Answer: [...valid.Answer, { ...valid.Answer[1], data: '::1' }] },
    'x'.repeat(17000),
  ])
    await assert.rejects(addr(host))
  status = 302
  body = valid
  await assert.rejects(addr(host))
})

test('all audited CONNECT origins reach the resolver; forbidden or unauthenticated ones never do', async (t) => {
  const { resourceGateway } = await import('./provider-network.mjs')
  const { connect } = await import('node:net'),
    { once } = await import('node:events')
  const seen = []
  const g = await resourceGateway('probe', undefined, async (host) => {
    seen.push(host)
    throw Error('stop before connect')
  })
  t.after(() => g.close())
  async function probe(host, secret = 'probe') {
    const sock = connect(g.port, '127.0.0.1')
    await once(sock, 'connect')
    const end = once(sock, 'close')
    sock.write(
      `CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}\r\nProxy-Authorization: Basic ${Buffer.from('guest:' + secret).toString('base64')}\r\n\r\n`
    )
    await end
  }
  const hosts = ['www.kuwo.cn', 'music.163.com', 'lxmusicapi.onrender.com', 'm-api.ceseet.me']
  for (const host of hosts) await probe(host)
  await probe('music.126.net')
  await probe('music.163.com.evil.example')
  await probe('www.kuwo.cn', 'wrong')
  assert.deepEqual(seen, hosts)
})

test('media pins each redirect hop while keeping the original TLS name', async (t) => {
  const { default: https } = await import('node:https')
  const ips = ['1.1.1.1', '9.9.9.9'],
    peers = [],
    looked = []
  t.mock.method(https, 'get', (url, opts) => {
    const req = new EventEmitter()
    assert.equal(opts.servername, url.hostname)
    assert.equal(opts.rejectUnauthorized, true)
    opts.lookup(url.hostname, {}, (err, ip, family) => {
      assert.ifError(err)
      assert.equal(family, 4)
      peers.push([url.hostname, ip])
      const res = Readable.from([Buffer.from('ID3')])
      Object.assign(
        res,
        peers.length === 1
          ? { statusCode: 302, headers: { location: 'https://cdn.music.126.net/track' } }
          : { statusCode: 200, headers: {} }
      )
      req.emit('response', res)
    })
    return req
  })
  const result = await readAudio('https://music.163.com/track', 'wy', undefined, async (host) => {
    looked.push(host)
    return ips.shift()
  })
  assert.equal(result.type, 'audio/mpeg')
  assert.deepEqual(peers, [
    ['music.163.com', '1.1.1.1'],
    ['cdn.music.126.net', '9.9.9.9'],
  ])
  await assert.rejects(readAudio('https://music.126.net/track', 'kw', undefined, async (h) => looked.push(h)))
  assert.deepEqual(looked, ['music.163.com', 'cdn.music.126.net'])
  for (const host of ['kuwo.cn', 'cdn.sycdn.kuwo.cn']) assert.equal(mediaTarget(`https://${host}/track`, 'kw').hostname, host)
})

test('DNS deadlines retain occupied slots until the underlying lookup settles', async () => {
  const { createAddressResolver } = await import('./provider-network.mjs')
  let release,
    calls = 0
  const wait = new Promise((r) => {
    release = r
  })
  const address = createAddressResolver([], {
    timeout: 15,
    system: () => {
      calls++
      return wait
    },
  })
  await Promise.all(Array.from({ length: 8 }, (_, i) => assert.rejects(address(`m${i}.kuwo.cn`))))
  await assert.rejects(address('m9.kuwo.cn'))
  assert.equal(calls, 8)
  release([{ address: '8.8.8.8' }])
  await new Promise((r) => setImmediate(r))
  assert.equal(await address('m9.kuwo.cn'), '8.8.8.8')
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
  const { createAddressResolver, dependencyGate } = await import('./provider-network.mjs')
  let calls = 0,
    time = 0,
    ip = '198.18.0.1'
  const gate = dependencyGate(
    createAddressResolver([], {
      system: async () => {
        calls++
        return [{ address: ip }]
      },
    }),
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
