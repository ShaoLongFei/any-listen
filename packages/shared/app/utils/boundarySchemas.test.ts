import assert from 'node:assert/strict'
import test from 'node:test'

import { VIRTUAL_PROTOCOL } from '@any-listen/common/tools'

import {
  assertValidBoundary,
  BoundaryValidationError,
  IPC_CALL_TYPES,
  parseIpcMessagePayload,
  parsePersistedSettings,
  parsePersistedSourceScores,
  parsePersistedTrackCacheBundles,
  parseRawIpcJsonFrame,
  parseUpstreamMusicUrl,
  parseUpstreamMusicUrlResponse,
} from './boundarySchemas'

// ---------------------------------------------------------------------------
// Boundary 1: IPC / WebSocket payloads (message2call wire protocol)
// ---------------------------------------------------------------------------

test('parseIpcMessagePayload accepts valid REQUEST, RESPONSE, CALLBACK_REQUEST, and CALLBACK_RESPONSE tuples', () => {
  const req = parseIpcMessagePayload([
    IPC_CALL_TYPES.REQUEST,
    'player.play_1',
    ['player', 'play'],
    [{ id: 'kw_100', quality: 'flac' }, 'func_0_abc'],
    [1],
  ])
  assert.equal(req.ok, true)
  if (req.ok) {
    assert.equal(req.value[0], IPC_CALL_TYPES.REQUEST)
    assert.deepEqual(req.value[2], ['player', 'play'])
  }

  const okResp = parseIpcMessagePayload([IPC_CALL_TYPES.RESPONSE, 'player.play_1', null, { playing: true }])
  assert.equal(okResp.ok, true)

  const voidResp = parseIpcMessagePayload([IPC_CALL_TYPES.RESPONSE, 'player.pause_2', null])
  assert.equal(voidResp.ok, true)

  const errResp = parseIpcMessagePayload([
    IPC_CALL_TYPES.CALLBACK_RESPONSE,
    'func_0_abc',
    { message: 'timeout', stack: 'Error: timeout' },
  ])
  assert.equal(errResp.ok, true)

  const cbReq = parseIpcMessagePayload([IPC_CALL_TYPES.CALLBACK_REQUEST, 'func_0_abc', ['progress', 42]])
  assert.equal(cbReq.ok, true)
})

test('parseIpcMessagePayload blocks prototype-chain traversal in REQUEST path segments', () => {
  const attacks = [
    ['__proto__', 'polluted'],
    ['constructor', 'constructor'],
    ['player', 'prototype', 'toString'],
    ['toString'],
    ['valueOf'],
    ['hasOwnProperty'],
    ['__defineGetter__'],
  ]

  for (const pathSegments of attacks) {
    const res = parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'evt_1', pathSegments, [], []])
    assert.equal(res.ok, false, `expected attack path ${JSON.stringify(pathSegments)} to be rejected`)
  }
})

test('parseIpcMessagePayload rejects malformed tuples, out-of-bounds callback indexes, and prototype keys in args', () => {
  assert.equal(parseIpcMessagePayload(null).ok, false)
  assert.equal(parseIpcMessagePayload({}).ok, false)
  assert.equal(parseIpcMessagePayload([99, 'id', [], [], []]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, '', ['a'], [], []]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id\n', ['a'], [], []]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id', [], [], []]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], [], []]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id', ['a'], ['x'], [1]]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id', ['a'], ['x'], [-1]]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.REQUEST, 'id', ['a'], ['x', 'y'], [0, 0]]).ok, false)
  assert.equal(parseIpcMessagePayload([IPC_CALL_TYPES.RESPONSE, 'id', { message: 123 }]).ok, false)

  // Raw JSON with explicit "__proto__" own key inside args must be rejected
  const protoFrame = parseRawIpcJsonFrame('[0,"evt_proto",["setting","save"],[{"__proto__":{"isAdmin":true}}],[]]')
  assert.equal(protoFrame.ok, false)
})

test('parseRawIpcJsonFrame enforces maxBytes before JSON.parse and rejects invalid JSON', () => {
  const validText = JSON.stringify([IPC_CALL_TYPES.REQUEST, 'ping_1', ['common', 'ping'], [], []])
  const valid = parseRawIpcJsonFrame(validText)
  assert.equal(valid.ok, true)

  const tooBig = parseRawIpcJsonFrame(validText, { maxBytes: 16 })
  assert.equal(tooBig.ok, false)

  const badJson = parseRawIpcJsonFrame('{broken')
  assert.equal(badJson.ok, false)

  assert.throws(
    () => assertValidBoundary('ws.ipc', badJson),
    (err: unknown) => err instanceof BoundaryValidationError && err.boundary === 'ws.ipc'
  )
})

// ---------------------------------------------------------------------------
// Boundary 2: Upstream music source URL responses
// ---------------------------------------------------------------------------

test('parseUpstreamMusicUrl accepts valid http(s), virtual protocol, and opt-in file/relative URLs', () => {
  const httpsRes = parseUpstreamMusicUrl('https://cdn.example.com/audio/track.flac?token=abc')
  assert.equal(httpsRes.ok, true)

  const virtualRes = parseUpstreamMusicUrl(`${VIRTUAL_PROTOCOL}proxy/winner.flac`)
  assert.equal(virtualRes.ok, true)

  // file:// rejected by default (web-server), allowed when desktop opts in
  assert.equal(parseUpstreamMusicUrl('file:///Users/demo/song.mp3').ok, false)
  assert.equal(parseUpstreamMusicUrl('file:///Users/demo/song.mp3', { allowFileProtocol: true }).ok, true)

  // Relative paths rejected by default, allowed when opted in
  assert.equal(parseUpstreamMusicUrl('/api/proxy/track.mp3').ok, false)
  assert.equal(parseUpstreamMusicUrl('/api/proxy/track.mp3', { allowRelativePath: true }).ok, true)
  // Protocol-relative URLs are always rejected
  assert.equal(parseUpstreamMusicUrl('//evil.example.com/track.mp3', { allowRelativePath: true }).ok, false)
})

test('parseUpstreamMusicUrl rejects dangerous schemes, control chars, CRLF injection, and oversized URLs', () => {
  const hostile = [
    '',
    '   ',
    'javascript:alert(1)',
    'data:audio/mpeg;base64,AAAA',
    'vbscript:msgbox(1)',
    'ftp://files.example.com/song.mp3',
    'https://cdn.example.com/a.mp3\r\nX-Injected: 1',
    'https://cdn.example.com/a\x00.mp3',
    'https://cdn.example.com/has space.mp3',
    `https://cdn.example.com/${'a'.repeat(5000)}`,
  ]
  for (const candidate of hostile) {
    const res = parseUpstreamMusicUrl(candidate, { allowFileProtocol: true, allowRelativePath: true })
    assert.equal(res.ok, false, `expected hostile URL ${JSON.stringify(candidate.slice(0, 64))} to be rejected`)
  }
})

test('parseUpstreamMusicUrlResponse validates object shape, quality token, and safe version metadata', () => {
  const ok = parseUpstreamMusicUrlResponse({
    url: 'https://cdn.example.com/song.flac',
    quality: 'flac24bit',
    contentVersion: 'v2',
    extraUntrusted: { nested: true },
  })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.value.url, 'https://cdn.example.com/song.flac')
    assert.equal(ok.value.quality, 'flac24bit')
    assert.equal(ok.value.contentVersion, 'v2')
    assert.equal('extraUntrusted' in ok.value, false)
  }

  const withFallback = parseUpstreamMusicUrlResponse(
    { url: 'https://cdn.example.com/song.mp3' },
    { fallbackQuality: '320k' }
  )
  assert.equal(withFallback.ok, true)
  if (withFallback.ok) assert.equal(withFallback.value.quality, '320k')

  assert.equal(parseUpstreamMusicUrlResponse({ url: 'javascript:evil()', quality: '128k' }).ok, false)
  assert.equal(parseUpstreamMusicUrlResponse({ url: 'https://cdn.example.com/a.mp3', quality: 'bad quality!' }).ok, false)
  assert.equal(parseUpstreamMusicUrlResponse('https://cdn.example.com/a.mp3').ok, false)
})

// ---------------------------------------------------------------------------
// Boundary 3: Persisted JSON state & settings
// ---------------------------------------------------------------------------

test('parsePersistedSettings strips prototype pollution keys, non-finite numbers, and excessive nesting', () => {
  const raw: unknown = JSON.parse(
    '{"version":"1.0.4","player.volume":0.8,"__proto__":{"polluted":true},"constructor":{"bad":1},"nested":{"__proto__":{"x":1},"ok":true}}'
  )
  const res = parsePersistedSettings(raw)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.value.sanitized.version, '1.0.4')
    assert.equal(res.value.sanitized['player.volume'], 0.8)
    assert.equal(Object.prototype.hasOwnProperty.call(res.value.sanitized, '__proto__'), false)
    assert.equal(Object.prototype.hasOwnProperty.call(res.value.sanitized, 'constructor'), false)
    assert.deepEqual(res.value.sanitized.nested, { ok: true })
    assert.deepEqual(res.value.droppedKeys.sort(), ['__proto__', 'constructor'])
  }

  const withBadValues = parsePersistedSettings({
    good: 'yes',
    nanVal: Number.NaN,
    infVal: Number.POSITIVE_INFINITY,
    fnVal: () => {},
    deep: { a: { b: { c: { d: 1 } } } },
  }, { maxDepth: 3 })
  assert.equal(withBadValues.ok, true)
  if (withBadValues.ok) {
    assert.deepEqual(withBadValues.value.sanitized, { good: 'yes' })
    assert.equal(withBadValues.value.droppedKeys.length, 4)
  }

  assert.equal(parsePersistedSettings(['not', 'an', 'object']).ok, false)
})

test('parsePersistedSourceScores validates finite non-negative stats and drops corrupted entries cleanly', () => {
  const raw: unknown = JSON.parse(
    JSON.stringify({
      'ext|src|kw|flac': {
        attempts: 10,
        successes: 9,
        failures: 1,
        interruptions: 0,
        latencySamples: 2,
        latencyTotalMs: 500,
        latencySamplesMs: [200, 300],
        lastAttemptAt: 1700000000000,
        consecutiveFailures: 0,
        cooldownUntil: 0,
      },
      'corrupt|negative': {
        attempts: -5,
        successes: 0,
        failures: 0,
      },
      'corrupt|unknownField': {
        attempts: 1,
        injected: 'nope',
      },
      'corrupt|badSamples': {
        attempts: 1,
        latencySamplesMs: ['bad'],
      },
    })
  )
  const res = parsePersistedSourceScores(raw)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.deepEqual(Object.keys(res.value.entries), ['ext|src|kw|flac'])
    assert.equal(res.value.entries['ext|src|kw|flac'].successes, 9)
    assert.equal(res.value.droppedKeys.length, 3)
  }
})

test('parsePersistedTrackCacheBundles sanitizes valid bundles, drops hostile coverUrl, and skips corrupt items', () => {
  const raw: unknown = JSON.parse(
    '{"kw:100":{"trackKey":"kw:100","musicId":"100","name":"晴天","singer":"周杰伦","source":"kw","quality":"flac","audioKeys":["a1.flac",123],"playUrlKeys":["p1"],"coverUrl":"javascript:alert(1)","hasLyric":true,"createdAt":1000,"lastAccess":2000},"__proto__":{"trackKey":"bad","createdAt":1,"lastAccess":1},"broken":{"trackKey":"","createdAt":-1,"lastAccess":0}}'
  )
  const res = parsePersistedTrackCacheBundles(raw)
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.deepEqual(Object.keys(res.value.entries), ['kw:100'])
    const bundle = res.value.entries['kw:100']
    assert.deepEqual(bundle.audioKeys, ['a1.flac'])
    assert.equal(bundle.coverUrl, undefined)
    assert.equal(bundle.hasLyric, true)
    assert.equal(res.value.droppedKeys.length, 2)
  }
})
