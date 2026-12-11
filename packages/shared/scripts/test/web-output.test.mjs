import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

test('release includes the guest runtime modules outside the public tree', async () => {
  for (const name of ['provider.mjs', 'provider-network.mjs', 'provider-worker.mjs']) {
    const source = new URL(`../../../web-server/src/modules/guest-listen/${name}`, import.meta.url)
    const release = new URL(`../../../../build/server/${name}`, import.meta.url)
    assert.deepEqual(await readFile(release), await readFile(source))
    await assert.rejects(stat(new URL(name, publicDir)), { code: 'ENOENT' })
  }
})

// Run after pnpm build:web. Both documents need their own hashed IPC entry.
const publicDir = new URL('../../../../build/public/', import.meta.url)
for (const [page, bridge] of [['index.html', 'view-main'], ['lyric/index.html', 'view-lyric']]) {
  test(`${page} loads its compiled player and IPC bridge`, async () => {
    const entry = new URL(page, publicDir)
    const html = await readFile(entry, 'utf8')
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => new URL(src, entry))
    assert.ok(scripts.length >= 2)
    assert.equal(scripts.filter((url) => url.href.startsWith(`${publicDir.href}${bridge}.ipc.`) && url.pathname.endsWith('.js')).length, 1)
    for (const script of scripts) {
      assert.ok(script.href.startsWith(publicDir.href))
      assert.ok((await stat(script)).size > 0)
    }
  })
}
