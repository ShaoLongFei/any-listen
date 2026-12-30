import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import { SharedDownloadCache } from './cache'
import { createRequire } from 'node:module'

// Match the app bundler's CommonJS interop for mixed-format workspace dependencies.
const require = createRequire(import.meta.url)
const { proxyServerState } = require('./state') as typeof import('./state')
const { proxyRequest } = require('./proxy') as typeof import('./proxy')

test('legacy cleanup preserves active shared downloads and removes legacy files', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'proxy-clean-'))
  const original = proxyServerState.cacheDir
  t.after(async () => { proxyServerState.cacheDir = original; await rm(dir, { recursive: true, force: true }) })
  proxyServerState.cacheDir = dir
  const shared = path.join(dir, 'shared'); await mkdir(shared)
  const cache = new SharedDownloadCache({ dir: shared })
  const { entry } = await cache.beginWriter('track.wav')
  await cache.append(entry, Buffer.from('ab'))
  await writeFile(path.join(dir, 'legacy.mp3'), 'old')
  const { clearCache } = require('./shared') as typeof import('./shared')
  await clearCache()
  assert.deepEqual(await readdir(dir), ['shared'])
  await cache.append(entry, Buffer.from('cd')); await cache.complete(entry)
  assert.equal(await readFile(entry.filePath, 'utf8'), 'abcd')
})

test('growing media and complete ranges agree on byte boundaries', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audio-range-'))
  const original = proxyServerState.sharedCache
  t.after(async () => { proxyServerState.sharedCache = original; await rm(dir, { recursive: true, force: true }) })
  const cache = new SharedDownloadCache({ dir })
  proxyServerState.sharedCache = cache
  const { entry } = await cache.beginWriter('track.wav')
  await cache.append(entry, Buffer.from('abc'))
  const partial = await proxyRequest(entry.key, { range: 'bytes=0-' })
  assert.equal(partial?.statusCode, 200)
  assert.equal(partial?.headers['content-length'], undefined)
  const streamed = buffer(partial!.body!)
  await cache.append(entry, Buffer.from('def'))
  await cache.complete(entry)
  assert.equal((await streamed).toString(), 'abcdef')
  const full = await proxyRequest(entry.key)
  assert.equal(full?.headers['content-length'], '6')
  assert.equal((await buffer(full!.body!)).toString(), 'abcdef')
  proxyServerState.sharedCache = new SharedDownloadCache({ dir })
  await proxyServerState.sharedCache.recover()
  const tail = await proxyRequest(entry.key, { range: 'bytes=-2' })
  assert.equal(tail?.statusCode, 206)
  assert.match(String(tail?.headers['content-type']), /^audio\/(x-)?wav/)
  assert.equal(tail?.headers['content-length'], '2')
  assert.equal(tail?.headers['content-range'], 'bytes 4-5/6')
  assert.equal((await buffer(tail!.body!)).toString(), 'ef')
  for (const range of ['bytes=4-2', 'bytes=-0']) {
    assert.equal((await proxyRequest(entry.key, { range }))?.statusCode, 416)
  }
  const invalid = await proxyRequest(entry.key, { range: 'bytes=6-' })
  assert.equal(invalid?.statusCode, 416)
  assert.equal(invalid?.headers['content-range'], 'bytes */6')
})

test('partial cache entry with attached tailRange serves tail 206 immediately before sequential head catches up', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'audio-tail-range-'))
  const original = proxyServerState.sharedCache
  t.after(async () => { proxyServerState.sharedCache = original; await rm(dir, { recursive: true, force: true }) })
  const cache = new SharedDownloadCache({ dir })
  proxyServerState.sharedCache = cache

  const headBytes = Buffer.from('ftyp-head-bytes-0123456789')
  const midBytes = Buffer.alloc(1024, 0xaa)
  const tailBytes = Buffer.from('moov-tail-index-payload')
  const totalSize = headBytes.length + midBytes.length + tailBytes.length
  const tailStart = headBytes.length + midBytes.length
  const tailEnd = totalSize - 1

  const { entry } = await cache.beginWriter('tail_moov.m4a', totalSize)
  await cache.append(entry, headBytes)
  // Attach tail bytes while midBytes has NOT been downloaded yet!
  cache.attachTailRange(entry, tailStart, tailEnd, Promise.resolve(tailBytes))

  // Browser jumps straight to tail to read moov -> must succeed immediately without waiting for midBytes!
  const tailRes = await proxyRequest(entry.key, { range: `bytes=${tailStart}-${tailEnd}` })
  assert.equal(tailRes?.statusCode, 206)
  assert.equal(tailRes?.headers['content-range'], `bytes ${tailStart}-${tailEnd}/${totalSize}`)
  assert.equal(tailRes?.headers['content-length'], String(tailBytes.length))
  assert.deepEqual(await buffer(tailRes!.body!), tailBytes)

  // Browser jumps back to head to start playback -> must also serve immediately from partial .part!
  const headRes = await proxyRequest(entry.key, { range: `bytes=0-${headBytes.length - 1}` })
  assert.equal(headRes?.statusCode, 206)
  assert.deepEqual(await buffer(headRes!.body!), headBytes)

  // Finish sequential download; tailRange should be released cleanly.
  await cache.append(entry, midBytes)
  await cache.append(entry, tailBytes)
  await cache.complete(entry)
  assert.equal(entry.tailRange, undefined)
})
