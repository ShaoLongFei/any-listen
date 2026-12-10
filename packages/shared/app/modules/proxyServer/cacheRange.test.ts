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
