import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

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

test('web output ships PWA manifest, service worker, and icons', async () => {
  const manifestRaw = await readFile(new URL('manifest.webmanifest', publicDir), 'utf8')
  const manifest = JSON.parse(manifestRaw)
  assert.equal(manifest.name, 'Any Listen')
  assert.equal(manifest.display, 'standalone')
  assert.ok((await stat(new URL('sw.js', publicDir))).size > 0)
  assert.ok((await stat(new URL('icons/icon.svg', publicDir))).size > 0)
  assert.ok((await stat(new URL('icons/icon-192.png', publicDir))).size > 0)
  assert.ok((await stat(new URL('icons/icon-512.png', publicDir))).size > 0)
})
