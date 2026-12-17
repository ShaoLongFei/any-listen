import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { isHiddenPath, sendFileStream } from './stream-file.ts'

test('isHiddenPath allows static assets when parent root contains dot directories', () => {
  const root = '/var/tmp/any-listen-build.test/.tmp/canary/release/public/'
  assert.equal(isHiddenPath(path.join(root, 'index.html'), root), false)
  assert.equal(isHiddenPath(path.join(root, 'lyric/index.html'), root), false)
  assert.equal(isHiddenPath(path.join(root, '.env'), root), true)
  assert.equal(isHiddenPath(path.join(root, '.git/config'), root), true)
  assert.equal(isHiddenPath('/var/tmp/any-listen-build.test/.tmp/canary/release/secret.txt', root), true)
})

test('isHiddenPath checks only filename when root is omitted', () => {
  assert.equal(isHiddenPath('/var/tmp/.tmp/media/track.mp3'), false)
  assert.equal(isHiddenPath('/var/tmp/media/.DS_Store'), true)
})

test('sendFileStream serves files under dot-prefixed root directories', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-file-'))
  try {
    const publicDir = path.join(tmpDir, '.tmp', 'release', 'public') + path.sep
    fs.mkdirSync(publicDir, { recursive: true })
    const htmlPath = path.join(publicDir, 'index.html')
    fs.writeFileSync(htmlPath, '<h1>ok</h1>')

    const headers = new Map<string, string>()
    const ctx = {
      method: 'HEAD',
      headers: {},
      status: 404,
      set: (k: string, v: string) => headers.set(k.toLowerCase(), v),
    } as unknown as Parameters<typeof sendFileStream>[0]

    await sendFileStream(ctx, htmlPath, { noCache: true, root: publicDir })
    assert.equal(ctx.status, 200)
    assert.equal(headers.get('content-type'), 'text/html')

    const hiddenCtx = {
      method: 'HEAD',
      headers: {},
      status: 404,
      set: () => {},
    } as unknown as Parameters<typeof sendFileStream>[0]
    const dotPath = path.join(publicDir, '.secret')
    fs.writeFileSync(dotPath, 'hidden')
    await sendFileStream(hiddenCtx, dotPath, { noCache: true, root: publicDir })
    assert.equal(hiddenCtx.status, 404)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
