import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Verify a local upstream checkout against the lock, without executing source scripts.
const checkout = process.argv[2]
assert.ok(checkout, 'Usage: node verify.mjs PATH_TO_UPSTREAM_CHECKOUT')
const lock = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'))
assert.equal(lock.repository, 'pdone/lx-music-source')
assert.match(lock.commit, /^[0-9a-f]{40}$/)
const blob = (path) => execFileSync('git', ['-C', checkout, 'show', `${lock.commit}:${path}`], { maxBuffer: 16 * 1024 * 1024 })
const readme = blob('README.md').toString('utf8')
const upstreamIds = new Set(Array.from(readme.matchAll(/https:\/\/raw\.githubusercontent\.com\/pdone\/lx-music-source\/main\/([a-z0-9_-]+)\/latest\.js/g), match => match[1]))
assert.ok(upstreamIds.size > 0)
assert.equal(lock.sources.length, upstreamIds.size)
for (const { id, path, sha256 } of lock.sources) {
  assert.ok(upstreamIds.delete(id), `Duplicate or unexpected source: ${id}`)
  assert.equal(path, `${id}/latest.js`)
  assert.equal(createHash('sha256').update(blob(path)).digest('hex'), sha256, `Upstream hash mismatch: ${id}`)
  const bundled = new URL(`../../app/modules/worker/extensionService/internalExtension/extensions/lxSource/scripts/${id}.js`, import.meta.url)
  assert.equal(createHash('sha256').update(readFileSync(bundled)).digest('hex'), sha256, `Bundled hash mismatch: ${id}`)
}
assert.equal(upstreamIds.size, 0)
console.log(`Verified ${lock.sources.length} catalog entries at ${lock.commit}`)
