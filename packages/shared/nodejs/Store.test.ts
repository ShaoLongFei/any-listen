import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import SafeFS from './SafeFS'
import Store from './Store'
import { writeFileAtomicSync, writeJsonAtomicSync } from './atomicJson'

await test('Store and SafeFS persist JSON and raw payloads atomically without leaving .tmp files', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'koda-store-test-'))
  t.after(async () => fs.rm(dir, { recursive: true, force: true }))

  const storePath = path.join(dir, 'nested', 'config.json')
  const store = new Store(storePath)
  store.set('theme', 'dark')
  store.set('volume', 0.8)
  assert.equal(store.get<string>('theme'), 'dark')
  assert.equal(store.has('volume'), true)

  const reloaded = new Store(storePath)
  assert.deepEqual(reloaded.getAll<{ theme: string; volume: number }>(), {
    theme: 'dark',
    volume: 0.8,
  })

  reloaded.delete('volume')
  assert.equal(reloaded.has('volume'), false)

  const rawPath = path.join(dir, 'nested', 'raw.bin')
  const safeFS = new SafeFS(rawPath)
  safeFS.writeFile('hello-atomic')
  assert.equal(safeFS.readFile()?.toString('utf8'), 'hello-atomic')

  safeFS.writeFile(Buffer.from([1, 2, 3, 4]))
  assert.deepEqual(safeFS.readFile(), Buffer.from([1, 2, 3, 4]))

  const directPath = path.join(dir, 'nested', 'direct.json')
  writeJsonAtomicSync(directPath, { ok: true }, { space: 2 })
  assert.deepEqual(JSON.parse(await fs.readFile(directPath, 'utf8')), { ok: true })

  const directTextPath = path.join(dir, 'nested', 'direct.txt')
  writeFileAtomicSync(directTextPath, 'sync-text')
  assert.equal(await fs.readFile(directTextPath, 'utf8'), 'sync-text')

  const entries = await fs.readdir(path.join(dir, 'nested'))
  assert.equal(
    entries.some((name) => name.endsWith('.tmp')),
    false,
    `Unexpected leftover .tmp files: ${entries.join(', ')}`
  )
})
