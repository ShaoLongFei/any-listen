import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { isKnownPlaceholderAudioHash, SharedDownloadCache } from './cache'

async function fixture(t: TestContext, quotaBytes = 8) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'cache-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return { cache: new SharedDownloadCache({ dir, quotaBytes }), dir }
}

test('concurrent consumers join one writer and reuse the completed file', async (t) => {
  const { cache } = await fixture(t)
  const [a, b] = await Promise.all([cache.beginWriter('x'), cache.beginWriter('x')])
  assert.equal(a.writer, true); assert.equal(b.writer, false)
  assert.equal(a.entry.refs, 2)
  await cache.append(a.entry, Buffer.from('abc'))
  await cache.complete(a.entry); await b.completed
  const c = await cache.beginWriter('x')
  assert.equal(c.writer, false); await c.completed
  assert.equal(await fs.readFile(c.entry.filePath, 'utf8'), 'abc')
})

test('known sizes reserve quota; unknown chunks cannot exceed it even in parallel', async (t) => {
  const { cache } = await fixture(t, 5)
  await cache.beginWriter('reserved', 3)
  await assert.rejects(cache.beginWriter('excess', 3), /quota/i)
  const { entry } = await cache.beginWriter('unknown')
  const outcomes = await Promise.allSettled([0, 1].map(() => cache.append(entry, Buffer.from('ab'))))
  assert.deepEqual(outcomes.map(r => r.status), ['fulfilled', 'rejected'])
  assert.equal((await fs.stat(entry.tempPath)).size, 2)
})

test('a partial reader follows appends across rename; live readers pin cached files', async (t) => {
  const { cache } = await fixture(t, 4)
  const { entry } = await cache.beginWriter('x')
  await cache.append(entry, Buffer.from('ab'))
  const stream = await cache.read('x'); assert.ok(stream)
  const read = buffer(stream)
  await cache.append(entry, Buffer.from('cd')); await cache.complete(entry)
  assert.equal((await read).toString(), 'abcd')
  await cache.release('x')
  const pinned = await cache.read('x'); assert.ok(pinned)
  await assert.rejects(cache.beginWriter('y', 2), /quota/i)
  await buffer(pinned)
  await cache.beginWriter('y', 2); assert.equal(cache.get('x'), undefined)
})

test('truncation is not published; failure rejects readers and joiners; retry starts clean', async (t) => {
  const { cache } = await fixture(t)
  const a = await cache.beginWriter('x', 4); const b = await cache.beginWriter('x')
  const out = await cache.read('x'); assert.ok(out)
  const readFailed = assert.rejects(buffer(out))
  await cache.append(a.entry, Buffer.from('ab'))
  await assert.rejects(cache.complete(a.entry), /length/i)
  await cache.fail(a.entry); await assert.rejects(b.completed); await readFailed
  const retry = await cache.beginWriter('x'); assert.equal(retry.writer, true)
  await cache.fail(a.entry); assert.equal(cache.get('x'), retry.entry)
  await assert.rejects(fs.stat(a.entry.filePath), { code: 'ENOENT' })
})

test('restart removes abandoned parts and enforces quota on completed files', async (t) => {
  const { cache, dir } = await fixture(t, 4)
  await fs.writeFile(join(dir, 'old.mp3'), 'abc'); await fs.utimes(join(dir, 'old.mp3'), 1, 1)
  await fs.writeFile(join(dir, 'new.wav'), 'abcd'); await fs.writeFile(join(dir, 'bad.part'), 'x')
  await cache.recover()
  assert.deepEqual(await fs.readdir(dir), ['new.wav'])
  const hit = await cache.beginWriter('new.wav'); assert.equal(hit.writer, false); await hit.completed
  assert.equal(hit.entry.size, 4)
})

test('default shared audio cache quota is 10 GiB', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'cache-quota-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const cache = new SharedDownloadCache({ dir })
  assert.equal((cache as unknown as { quotaBytes: number }).quotaBytes, 10 * 1024 * 1024 * 1024)
})

test('persists metadata index, reports total size/entries, deletes inactive items, and prunes duplicate small stubs on recover', async (t) => {
  const root = await fs.mkdtemp(join(tmpdir(), 'cache-index-'))
  const dir = join(root, 'shared')
  const indexPath = join(root, 'shared-audio-index.json')
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(dir, { recursive: true })

  const cache = new SharedDownloadCache({ dir, quotaBytes: 1024 * 1024, indexPath })
  const w1 = await cache.beginWriter('req1.128k.hash1.mp3', undefined, 10, { name: '晴天', singer: '周杰伦', source: 'tx', quality: '128k', ext: 'mp3' })
  await cache.append(w1.entry, Buffer.alloc(1024, 1))
  await cache.complete(w1.entry)
  cache.release(w1.entry)

  const active = await cache.beginWriter('req2.320k.hash2.mp3', undefined, 10, { name: '稻香', singer: '周杰伦', source: 'kw', quality: '320k', ext: 'mp3' })
  await cache.append(active.entry, Buffer.alloc(512, 2))

  assert.equal(cache.getTotalSize(), 1536)
  assert.equal(cache.listEntries().length, 2)
  assert.equal(await cache.deleteEntry(active.entry.key), false)
  const cleared = await cache.clear()
  assert.equal(cleared.removed, 1)
  assert.equal(cleared.skippedActive, 1)
  await cache.complete(active.entry)
  cache.release(active.entry)

  // Write 3 identical small placeholder files (<150 KB) to verify recover prunes them while keeping real files.
  const stubBuf = Buffer.alloc(84_972, 7)
  await fs.writeFile(join(dir, 'stub1.128k.aaa.mp3'), stubBuf)
  await fs.writeFile(join(dir, 'stub2.128k.bbb.mp3'), stubBuf)
  await fs.writeFile(join(dir, 'stub3.128k.ccc.mp3'), stubBuf)
  await fs.writeFile(join(dir, 'real.128k.ddd.mp3'), Buffer.alloc(200_000, 9))

  const recovered = new SharedDownloadCache({ dir, quotaBytes: 1024 * 1024, indexPath })
  await recovered.recover()
  const keys = recovered.listEntries().map((e) => e.key).sort()
  assert.deepEqual(keys, ['real.128k.ddd.mp3', 'req2.320k.hash2.mp3'])
  const item = recovered.listEntries().find((e) => e.key === 'req2.320k.hash2.mp3')
  assert.equal(item?.name, '稻香')
  assert.equal(item?.singer, '周杰伦')
})

test('recognizes known 185KB anti-hotlink placeholder hash', () => {
  assert.equal(isKnownPlaceholderAudioHash('f1e084c8fb00d0d543ae5264f8265b3821f836672d6561b6eb97a98de9584bb5'), true)
})

test('invalidateEntry detaches a pinned complete entry so refresh can immediately replace it', async (t) => {
  const { cache } = await fixture(t, 64)
  const w1 = await cache.beginWriter('corrupt.mp3')
  await cache.append(w1.entry, Buffer.from('bad'))
  await cache.complete(w1.entry)
  cache.release(w1.entry)

  const reader = await cache.read('corrupt.mp3')
  assert.ok(reader)
  assert.equal(cache.get('corrupt.mp3')?.refs, 1)
  // Normal deleteEntry refuses pinned entry, but invalidateEntry detaches it for refresh
  assert.equal(await cache.deleteEntry('corrupt.mp3'), false)
  assert.equal(await cache.invalidateEntry('corrupt.mp3'), true)
  assert.equal(cache.get('corrupt.mp3'), undefined)

  const w2 = await cache.beginWriter('corrupt.mp3')
  assert.equal(w2.writer, true)
  await cache.append(w2.entry, Buffer.from('good'))
  await cache.complete(w2.entry)
  cache.release(w2.entry)
  assert.equal(await fs.readFile(w2.entry.filePath, 'utf8'), 'good')

  reader.destroy()
})

test('unknown-length append reserves quota without blocking concurrent reads and completes cleanly', async (t) => {
  const { cache } = await fixture(t, 128)
  const ready = await cache.beginWriter('ready.mp3')
  await cache.append(ready.entry, Buffer.from('hello'))
  await cache.complete(ready.entry)
  cache.release(ready.entry)

  const chunked = await cache.beginWriter('chunked.mp3')
  const append1 = cache.append(chunked.entry, Buffer.from('1234'))
  const append2 = cache.append(chunked.entry, Buffer.from('5678'))
  const readStream = await cache.read('ready.mp3')
  assert.ok(readStream)
  assert.equal((await buffer(readStream)).toString(), 'hello')

  await Promise.all([append1, append2])
  await cache.complete(chunked.entry)
  cache.release(chunked.entry)
  const chunkedStream = await cache.read('chunked.mp3')
  assert.ok(chunkedStream)
  assert.equal((await buffer(chunkedStream)).toString(), '12345678')
})
