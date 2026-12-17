import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { SharedDownloadCache } from './cache'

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

test('default shared audio cache quota is 5 GiB', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'cache-quota-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const cache = new SharedDownloadCache({ dir })
  assert.equal((cache as unknown as { quotaBytes: number }).quotaBytes, 5 * 1024 * 1024 * 1024)
})
