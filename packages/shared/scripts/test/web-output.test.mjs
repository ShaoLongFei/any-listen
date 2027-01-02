import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'

// Run after pnpm build:web. Both documents need their own hashed IPC entry and hashed shared chunks.
const publicDir = new URL('../../../../build/public/', import.meta.url)
const HASHED_CHUNK_RE = /\.[A-Za-z0-9_-]{6,}\.js$/

for (const [page, bridge] of [['index.html', 'view-main'], ['lyric/index.html', 'view-lyric']]) {
  test(`${page} loads its compiled player and IPC bridge with hashed chunks`, async () => {
    const entry = new URL(page, publicDir)
    const html = await readFile(entry, 'utf8')
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(([, src]) => new URL(src, entry))
    assert.ok(scripts.length >= 2)
    const ipcScripts = scripts.filter(
      (url) => url.href.startsWith(`${publicDir.href}${bridge}.ipc.`) && url.pathname.endsWith('.js')
    )
    assert.equal(ipcScripts.length, 1)
    for (const script of scripts) {
      assert.ok(script.href.startsWith(publicDir.href))
      assert.ok((await stat(script)).size > 0)
    }

    const ipcSource = await readFile(ipcScripts[0], 'utf8')
    const staticImports = [...ipcSource.matchAll(/\bfrom\s*["'](\.[^"']+\.js)["']/g)].map(([, rel]) => rel)
    assert.ok(staticImports.length > 0, `expected ${bridge}.ipc bundle to reference at least one shared chunk`)
    for (const relImport of staticImports) {
      const chunkUrl = new URL(relImport, ipcScripts[0])
      assert.ok(chunkUrl.href.startsWith(publicDir.href))
      assert.ok((await stat(chunkUrl)).size > 0)
      assert.match(
        chunkUrl.pathname,
        HASHED_CHUNK_RE,
        `shared preload chunk "${relImport}" must include a content hash for immutable caching`
      )
    }
  })
}
