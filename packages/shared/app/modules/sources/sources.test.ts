import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { BuiltInSourceEngine, createLXScriptSandbox, resolveLxSourceRoot } from './index'

test('createLXScriptSandbox isolates third-party scripts, resolves URLs, and swallows unsupported lx.on(undefined)', async () => {
  const root = resolveLxSourceRoot()
  const preloadCode = await fs.readFile(path.join(root, 'isolate-preload.js'), 'utf8')
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)

  const scriptCode = `
    // Deliberately trigger legacy LX script bug that used to crash extension-service.worker:
    globalThis.lx.on(undefined, () => {})
    globalThis.lx.on(globalThis.lx.EVENT_NAMES.request, async ({ source, info }) => {
      return 'https://cdn.example.com/' + source + '/' + info.musicInfo.songmid + '/' + info.type + '.mp3'
    })
    globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, {
      sources: {
        kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] },
        wy: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
      }
    })
  `

  const sandbox = await createLXScriptSandbox({
    scriptInfo: {
      id: 'mock-source',
      name: 'Mock Source',
      fileName: 'mock-source.js',
      fileDesc: 'mock',
      version: '1.0.0',
      author: 'test',
      description: '',
      homepage: '',
      allowShowUpdateAlert: false,
    },
    preloadCode,
    scriptCode,
  })

  try {
    const sources = await sandbox.waitForInit(2000)
    assert.deepEqual(sources, { kw: ['128k', '320k'], wy: ['128k'] })
    const url = await sandbox.getMusicUrl({ source: 'kw', songmid: '98765', name: 'Test', singer: 'Singer' }, '320k')
    assert.equal(url, 'https://cdn.example.com/kw/98765/320k.mp3')
    await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(unhandled, [])
  } finally {
    sandbox.destroy()
    process.off('unhandledRejection', onUnhandled)
  }
})

test('BuiltInSourceEngine verifies SHA-256 integrity, enumerates valid scripts, and resolves music URLs', async () => {
  const realRoot = resolveLxSourceRoot()
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'any-listen-sources-test-'))
  try {
    await fs.mkdir(path.join(tmpDir, 'scripts'), { recursive: true })
    await fs.copyFile(path.join(realRoot, 'isolate-preload.js'), path.join(tmpDir, 'isolate-preload.js'))

    const goodScript = `
      globalThis.lx.on(globalThis.lx.EVENT_NAMES.request, async ({ info }) => {
        return 'https://audio.example.org/track/' + info.musicInfo.songmid + '.flac'
      })
      globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, {
        sources: { kg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', 'flac'] } }
      })
    `
    const badScript = `globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, { sources: { kg: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } })`
    await fs.writeFile(path.join(tmpDir, 'scripts/good.js'), goodScript, 'utf8')
    await fs.writeFile(path.join(tmpDir, 'scripts/tampered.js'), badScript, 'utf8')

    const engine = new BuiltInSourceEngine({
      assetsRoot: tmpDir,
      sources: [
        { id: 'good', sha256: createHash('sha256').update(goodScript).digest('hex') },
        { id: 'tampered', sha256: '0'.repeat(64) },
      ],
      commit: 'test-commit',
      log: { info: () => {}, warn: () => {}, error: () => {} },
    })

    try {
      const list = await engine.enumerate()
      assert.equal(list.length, 1)
      assert.equal(list[0].id, 'good')
      assert.deepEqual(list[0].sources, { kg: ['128k', 'flac'] })

      const resolved = await engine.resolve(
        'good',
        {
          id: 'kg_42',
          name: 'Test Song',
          singer: 'Artist',
          interval: '03:30',
          meta: { source: 'kg', musicId: '42', hash: 'abc', albumName: '', qualitys: {} },
        } as any,
        'flac'
      )
      assert.equal(resolved.url, 'https://audio.example.org/track/42.flac')
      assert.equal(resolved.quality, 'flac')
    } finally {
      engine.destroy()
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('createLXScriptSandbox blocks SSRF requests to loopback and cloud metadata endpoints', async () => {
  const root = resolveLxSourceRoot()
  const preloadCode = await fs.readFile(path.join(root, 'isolate-preload.js'), 'utf8')

  const scriptCode = `
    globalThis.lx.on(globalThis.lx.EVENT_NAMES.request, async ({ info }) => {
      return await new Promise((resolve, reject) => {
        globalThis.lx.request(info.musicInfo.songmid, { method: 'get' }, (err, resp) => {
          if (err) return reject(err)
          resolve(String(resp && resp.body))
        })
      })
    })
    globalThis.lx.send(globalThis.lx.EVENT_NAMES.inited, {
      sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } }
    })
  `

  const sandbox = await createLXScriptSandbox({
    scriptInfo: {
      id: 'ssrf-test',
      name: 'SSRF Test',
      fileName: 'ssrf-test.js',
      fileDesc: 'test',
      version: '1.0.0',
      author: 'test',
      description: '',
      homepage: '',
      allowShowUpdateAlert: false,
    },
    preloadCode,
    scriptCode,
  })

  try {
    await sandbox.waitForInit(2000)
    await assert.rejects(
      () => sandbox.getMusicUrl({ source: 'kw', songmid: 'http://127.0.0.1:9500/healthz', name: 'x', singer: 'y' }, '128k'),
      /Blocked IP address/i
    )
    await assert.rejects(
      () =>
        sandbox.getMusicUrl(
          { source: 'kw', songmid: 'http://169.254.169.254/latest/meta-data/', name: 'x', singer: 'y' },
          '128k'
        ),
      /Blocked IP address/i
    )
  } finally {
    sandbox.destroy()
  }
})
