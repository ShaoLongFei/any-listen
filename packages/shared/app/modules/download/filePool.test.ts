import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'

import { KNOWN_ERROR_AUDIO_HASHES } from '../proxyServer/cache'
import { GlobalDownloadFilePool, linkOrCopyAtomic } from './filePool'
import {
  DOWNLOAD_QUALITIES,
  buildAudioFileKey,
  buildCoverFileKey,
  buildDownloadTrackKey,
  isSafeAssetFileKey,
  maxQuality,
  qualityFallbackChain,
  qualityRank,
} from './quality'

async function createPoolFixture(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-pool-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const pool = new GlobalDownloadFilePool(dir)
  await pool.init()
  return { dir, pool }
}

const makeTrack = (source: string, musicId: string, id = 'fallback-id'): AnyListen.Music.MusicInfo =>
  ({
    id,
    name: 'Test Track',
    singer: 'Test Singer',
    interval: '03:30',
    meta: {
      source,
      musicId,
      albumName: 'Test Album',
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  }) as AnyListen.Music.MusicInfo

test('quality ranking, fallback chain, safe key validation, and deterministic key builders', () => {
  assert.deepEqual(DOWNLOAD_QUALITIES, ['128k', '320k', 'flac', 'flac24bit'])
  assert.equal(qualityRank('128k'), 1)
  assert.equal(qualityRank('320k'), 2)
  assert.equal(qualityRank('flac'), 3)
  assert.equal(qualityRank('flac24bit'), 4)
  assert.equal(qualityRank('unknown'), 0)
  assert.equal(qualityRank('toString'), 0)

  assert.equal(maxQuality('128k', 'flac'), 'flac')
  assert.equal(maxQuality('flac24bit', '320k'), 'flac24bit')
  assert.equal(maxQuality('unknown', '320k'), '320k')
  assert.equal(maxQuality('unknown', 'other'), '128k')

  assert.deepEqual(qualityFallbackChain('flac24bit'), ['flac24bit', 'flac', '320k', '128k'])
  assert.deepEqual(qualityFallbackChain('flac'), ['flac', '320k', '128k'])
  assert.deepEqual(qualityFallbackChain('320k'), ['320k', '128k'])
  assert.deepEqual(qualityFallbackChain('128k'), ['128k'])

  assert.equal(isSafeAssetFileKey('0123456789abcdef0123456789abcdef.flac'), true)
  assert.equal(isSafeAssetFileKey('0123456789abcdef.mp3'), true)
  assert.equal(isSafeAssetFileKey('../0123456789abcdef.mp3'), false)
  assert.equal(isSafeAssetFileKey('0123456789ABCDEF0123456789ABCDEF.mp3'), false)
  assert.equal(isSafeAssetFileKey('short.mp3'), false)
  assert.equal(isSafeAssetFileKey('0123456789abcdef.toolong'), false)
  assert.equal(isSafeAssetFileKey('0123456789abcdef.a'), false)
  assert.equal(isSafeAssetFileKey('sub/0123456789abcdef.mp3'), false)

  const trackKey = buildDownloadTrackKey(makeTrack('tx', '001234'))
  assert.equal(trackKey, 'tx:001234')
  assert.equal(buildDownloadTrackKey(makeTrack('kw', '', 'id-99')), 'kw:id-99')

  const audioKey1 = buildAudioFileKey(trackKey, 'flac', '.FLAC')
  const audioKey2 = buildAudioFileKey(trackKey, 'flac', 'flac')
  const audioKey320 = buildAudioFileKey(trackKey, '320k', 'mp3')
  assert.equal(audioKey1, audioKey2)
  assert.notEqual(audioKey1, audioKey320)
  assert.equal(isSafeAssetFileKey(audioKey1), true)
  assert.ok(audioKey1.endsWith('.flac'))

  const coverKey = buildCoverFileKey('https://example.com/cover.jpg', 'PNG')
  assert.equal(isSafeAssetFileKey(coverKey), true)
  assert.ok(coverKey.endsWith('.png'))
  assert.equal(coverKey, buildCoverFileKey('https://example.com/cover.jpg', '.png'))
})

test('Review Focus #3: Web multi-device ref-count keeps file for deviceB when deviceA releases and persists across restart', async (t) => {
  const { dir, pool } = await createPoolFixture(t)

  const tmp = path.join(dir, 'sample.part')
  await fs.writeFile(tmp, Buffer.from('real-audio-bytes-payload'))
  const fileKey = '0123456789abcdef0123456789abcdef.flac'

  const adopted = await pool.adoptFromTemp('audio', tmp, fileKey, 'deviceA')
  assert.equal(adopted.fileKey, fileKey)
  assert.equal(adopted.sizeBytes, Buffer.byteLength('real-audio-bytes-payload'))
  await assert.rejects(fs.stat(tmp), { code: 'ENOENT' })

  await pool.retain('audio', fileKey, 'deviceB')

  // Reload from persisted global-ref-index.json to confirm durability.
  const reloaded = new GlobalDownloadFilePool(dir)
  await reloaded.init()

  const unlinkedAfterA = await reloaded.release('audio', fileKey, 'deviceA')
  assert.equal(unlinkedAfterA, false)
  assert.equal(await reloaded.hasFile('audio', fileKey), true)

  const unlinkedAfterB = await reloaded.release('audio', fileKey, 'deviceB')
  assert.equal(unlinkedAfterB, true)
  assert.equal(await reloaded.hasFile('audio', fileKey), false)

  // Double release is idempotent.
  assert.equal(await reloaded.release('audio', fileKey, 'deviceB'), false)
})

test('adoptFromTemp rejects placeholder and empty audio files and unlinks temp file', async (t) => {
  const { dir, pool } = await createPoolFixture(t)

  const fakePlaceholder = Buffer.from('synthetic-error-audio-stub-bytes')
  const placeholderHash = createHash('sha256').update(fakePlaceholder).digest('hex')
  KNOWN_ERROR_AUDIO_HASHES.add(placeholderHash)
  t.after(() => {
    KNOWN_ERROR_AUDIO_HASHES.delete(placeholderHash)
  })

  const stubTmp = path.join(dir, 'stub.part')
  await fs.writeFile(stubTmp, fakePlaceholder)
  const stubKey = buildAudioFileKey('tx:stub', '128k', 'mp3')

  await assert.rejects(pool.adoptFromTemp('audio', stubTmp, stubKey, 'deviceA'), /placeholder/i)
  await assert.rejects(fs.stat(stubTmp), { code: 'ENOENT' })
  assert.equal(await pool.hasFile('audio', stubKey), false)
  assert.equal(await pool.findReusableAudio('tx:stub', '128k'), null)

  const emptyTmp = path.join(dir, 'empty.part')
  await fs.writeFile(emptyTmp, Buffer.alloc(0))
  const emptyKey = buildAudioFileKey('tx:empty', '128k', 'mp3')

  await assert.rejects(pool.adoptFromTemp('audio', emptyTmp, emptyKey, 'deviceA'), /empty/i)
  await assert.rejects(fs.stat(emptyTmp), { code: 'ENOENT' })
  assert.equal(await pool.hasFile('audio', emptyKey), false)
})

test('promoteFromSharedCache hardlinks/copies valid audio without deleting source and rejects placeholders', async (t) => {
  const { dir, pool } = await createPoolFixture(t)
  const cacheDir = path.join(dir, 'shared-cache')
  await fs.mkdir(cacheDir, { recursive: true })

  const realPayload = Buffer.from('shared-cache-flac-content-123456')
  const cacheFile = path.join(cacheDir, 'req1.flac.abc.flac')
  await fs.writeFile(cacheFile, realPayload)
  const targetKey = buildAudioFileKey('tx:promoted', 'flac', 'flac')

  const result = await pool.promoteFromSharedCache(cacheFile, targetKey, 'deviceA')
  assert.equal(result.fileKey, targetKey)
  assert.equal(result.sizeBytes, realPayload.byteLength)
  assert.equal(await pool.hasFile('audio', targetKey), true)

  // Original shared cache file must remain intact.
  assert.deepEqual(await fs.readFile(cacheFile), realPayload)
  // Promoting again for same inode and another device must succeed and retain both.
  await pool.promoteFromSharedCache(cacheFile, targetKey, 'deviceB')
  assert.equal(await pool.release('audio', targetKey, 'deviceA'), false)
  assert.equal(await pool.hasFile('audio', targetKey), true)
  assert.equal(await pool.release('audio', targetKey, 'deviceB'), true)
  assert.deepEqual(await fs.readFile(cacheFile), realPayload)

  // Reject placeholder in shared cache without unlinking shared cache source.
  const stubBytes = Buffer.from('shared-cache-placeholder-audio')
  const stubHash = createHash('sha256').update(stubBytes).digest('hex')
  KNOWN_ERROR_AUDIO_HASHES.add(stubHash)
  t.after(() => {
    KNOWN_ERROR_AUDIO_HASHES.delete(stubHash)
  })
  const stubCacheFile = path.join(cacheDir, 'stub.128k.zzz.mp3')
  await fs.writeFile(stubCacheFile, stubBytes)
  const stubTargetKey = buildAudioFileKey('tx:stub-cache', '128k', 'mp3')
  await assert.rejects(pool.promoteFromSharedCache(stubCacheFile, stubTargetKey, 'deviceA'), /placeholder/i)
  assert.equal(await pool.hasFile('audio', stubTargetKey), false)
  assert.deepEqual(await fs.readFile(stubCacheFile), stubBytes)
})

test('findReusableAudio matches equal or higher quality across devices and skips missing files', async (t) => {
  const { dir, pool } = await createPoolFixture(t)
  const trackKey = 'tx:reusable-1'

  const tmp320 = path.join(dir, 't320.part')
  await fs.writeFile(tmp320, Buffer.from('audio-320k'))
  const key320 = buildAudioFileKey(trackKey, '320k', 'mp3')
  await pool.adoptFromTemp('audio', tmp320, key320, 'deviceA')

  const tmpFlac = path.join(dir, 'tflac.part')
  await fs.writeFile(tmpFlac, Buffer.from('audio-flac-higher-quality'))
  const keyFlac = buildAudioFileKey(trackKey, 'flac', 'flac')
  await pool.adoptFromTemp('audio', tmpFlac, keyFlac, 'deviceB')

  const matchFor128 = await pool.findReusableAudio(trackKey, '128k')
  assert.ok(matchFor128)
  assert.equal(matchFor128.fileKey, keyFlac)
  assert.equal(matchFor128.quality, 'flac')
  assert.equal(matchFor128.ext, 'flac')
  assert.equal(matchFor128.sizeBytes, Buffer.byteLength('audio-flac-higher-quality'))
  assert.equal(matchFor128.filePath, pool.resolvePath('audio', keyFlac))

  assert.equal(await pool.findReusableAudio(trackKey, 'flac24bit'), null)

  // If higher-quality file disappeared on disk, fall back to the intact 320k file.
  await fs.unlink(pool.resolvePath('audio', keyFlac)!)
  const fallbackMatch = await pool.findReusableAudio(trackKey, '320k')
  assert.ok(fallbackMatch)
  assert.equal(fallbackMatch.fileKey, key320)
  assert.equal(fallbackMatch.quality, '320k')
  assert.equal(fallbackMatch.ext, 'mp3')
})

test('resolvePath guards against unsafe keys and invalid kinds; covers pool is independent', async (t) => {
  const { dir, pool } = await createPoolFixture(t)

  assert.equal(pool.resolvePath('audio', '../evil.mp3'), null)
  assert.equal(pool.resolvePath('audio', 'audio/0123456789abcdef.mp3'), null)
  assert.equal(pool.resolvePath('invalid' as 'audio', '0123456789abcdef.mp3'), null)
  assert.equal(await pool.hasFile('audio', '../evil.mp3'), false)
  assert.equal(await pool.hasFile('invalid' as 'audio', '0123456789abcdef.mp3'), false)

  const coverTmp = path.join(dir, 'cover.part')
  await fs.writeFile(coverTmp, Buffer.from('jpeg-bytes'))
  const coverKey = buildCoverFileKey('https://example.com/a.jpg', 'jpg')
  await pool.adoptFromTemp('covers', coverTmp, coverKey, 'deviceA')
  assert.equal(await pool.hasFile('covers', coverKey), true)
  assert.equal(await pool.hasFile('audio', coverKey), false)
  assert.equal(await pool.release('covers', coverKey, 'deviceA'), true)
  assert.equal(await pool.hasFile('covers', coverKey), false)
})

test('active-accounts.json persists across restart, cleanupOrphanPartFiles removes .part files, and getFreeDiskBytes succeeds', async (t) => {
  const { dir, pool } = await createPoolFixture(t)

  assert.deepEqual(pool.getActiveAccounts(), [])
  await pool.setAccountHasPendingTasks('deviceA', true)
  await pool.setAccountHasPendingTasks('deviceB', true)
  assert.deepEqual(pool.getActiveAccounts().sort(), ['deviceA', 'deviceB'])

  await pool.setAccountHasPendingTasks('deviceA', false)
  const reloaded = new GlobalDownloadFilePool(dir)
  await reloaded.init()
  assert.deepEqual(reloaded.getActiveAccounts(), ['deviceB'])

  // Create orphan .part files across root, audio, and covers, plus valid files that must stay.
  await fs.writeFile(path.join(dir, 'root.part'), 'x')
  await fs.writeFile(path.join(dir, 'audio', 'a.part'), 'y')
  await fs.writeFile(path.join(dir, 'covers', 'c.part'), 'z')
  const validKey = buildAudioFileKey('tx:keep', '128k', 'mp3')
  const validTmp = path.join(dir, 'keep.bin')
  await fs.writeFile(validTmp, Buffer.from('keep-me'))
  await reloaded.adoptFromTemp('audio', validTmp, validKey, 'deviceB')

  const removed = await reloaded.cleanupOrphanPartFiles()
  assert.equal(removed, 3)
  assert.equal(await reloaded.hasFile('audio', validKey), true)
  assert.deepEqual(reloaded.getActiveAccounts(), ['deviceB'])

  const freeBytes = await reloaded.getFreeDiskBytes()
  assert.ok(Number.isFinite(freeBytes) && freeBytes > 0)
})

test('concurrent retain calls are serialized without losing index entries', async (t) => {
  const { dir, pool } = await createPoolFixture(t)
  const tmp = path.join(dir, 'concurrent.part')
  await fs.writeFile(tmp, Buffer.from('concurrent-audio'))
  const fileKey = buildAudioFileKey('tx:concurrent', '320k', 'mp3')
  await pool.adoptFromTemp('audio', tmp, fileKey, 'device-0')

  await Promise.all(Array.from({ length: 10 }, (_, idx) => pool.retain('audio', fileKey, `device-${idx + 1}`)))

  const reloaded = new GlobalDownloadFilePool(dir)
  await reloaded.init()
  for (let i = 0; i < 10; i++) {
    assert.equal(await reloaded.release('audio', fileKey, `device-${i}`), false)
  }
  assert.equal(await reloaded.hasFile('audio', fileKey), true)
  assert.equal(await reloaded.release('audio', fileKey, 'device-10'), true)
  assert.equal(await reloaded.hasFile('audio', fileKey), false)
})

test('release preserves ref state on unlink error and allows subsequent retry to succeed', async (t) => {
  const { dir, pool } = await createPoolFixture(t)
  const tmp = path.join(dir, 'retry-unlink.part')
  await fs.writeFile(tmp, Buffer.from('retry-audio-bytes'))
  const fileKey = buildAudioFileKey('tx:retry-unlink', 'flac', 'flac')
  await pool.adoptFromTemp('audio', tmp, fileKey, 'deviceA')
  const targetPath = pool.resolvePath('audio', fileKey)!

  const origUnlink = fs.unlink
  let failOnce = true
  fs.unlink = (async (p: Parameters<typeof fs.unlink>[0]) => {
    if (failOnce && String(p) === targetPath) {
      failOnce = false
      const err = Object.assign(new Error('resource busy'), { code: 'EBUSY' })
      throw err
    }
    return origUnlink(p)
  }) as typeof fs.unlink
  t.after(() => {
    fs.unlink = origUnlink
  })

  await assert.rejects(pool.release('audio', fileKey, 'deviceA'), { code: 'EBUSY' })
  assert.equal(await pool.hasFile('audio', fileKey), true)
  assert.ok(await pool.findReusableAudio('tx:retry-unlink', 'flac'))

  // Retry succeeds cleanly and unlinks the file + cleans up the index.
  assert.equal(await pool.release('audio', fileKey, 'deviceA'), true)
  assert.equal(await pool.hasFile('audio', fileKey), false)
  assert.equal(await pool.findReusableAudio('tx:retry-unlink', 'flac'), null)
})

test('persist failures roll back in-memory state across retain, release, adopt, promote, and activeAccounts', async (t) => {
  const { dir, pool } = await createPoolFixture(t)
  const tmp = path.join(dir, 'persist-fail.part')
  await fs.writeFile(tmp, Buffer.from('persist-audio-bytes'))
  const fileKey = buildAudioFileKey('tx:persist-fail', '320k', 'mp3')
  await pool.adoptFromTemp('audio', tmp, fileKey, 'deviceA')

  const refIndexPath = path.join(dir, 'global-ref-index.json')
  const activeAccountsPath = path.join(dir, 'active-accounts.json')
  const origRename = fs.rename
  const failTargets = new Set<string>()
  fs.rename = (async (oldPath: Parameters<typeof fs.rename>[0], newPath: Parameters<typeof fs.rename>[1]) => {
    if (failTargets.has(String(newPath))) {
      throw Object.assign(new Error('simulated persist failure'), { code: 'EIO' })
    }
    return origRename(oldPath, newPath)
  }) as typeof fs.rename
  t.after(() => {
    fs.rename = origRename
  })

  // 1. retain rollback
  failTargets.add(refIndexPath)
  await assert.rejects(pool.retain('audio', fileKey, 'deviceB'), { code: 'EIO' })
  failTargets.clear()
  // deviceB was rolled back, so releasing deviceA alone must unlink the file.
  assert.equal(await pool.release('audio', fileKey, 'deviceB'), false)
  assert.equal(await pool.release('audio', fileKey, 'deviceA'), true)

  // 2. adoptFromTemp rollback on ref index persist failure
  const tmp2 = path.join(dir, 'adopt-fail.part')
  await fs.writeFile(tmp2, Buffer.from('adopt-fail-bytes'))
  const fileKey2 = buildAudioFileKey('tx:adopt-fail', '128k', 'mp3')
  failTargets.add(refIndexPath)
  await assert.rejects(pool.adoptFromTemp('audio', tmp2, fileKey2, 'deviceA'), { code: 'EIO' })
  failTargets.clear()
  assert.equal(await pool.findReusableAudio('tx:adopt-fail', '128k'), null)

  // 3. promoteFromSharedCache rollback on ref index persist failure
  const cacheFile = path.join(dir, 'cache-fail.mp3')
  await fs.writeFile(cacheFile, Buffer.from('cache-fail-bytes'))
  const fileKey3 = buildAudioFileKey('tx:promote-fail', '320k', 'mp3')
  failTargets.add(refIndexPath)
  await assert.rejects(pool.promoteFromSharedCache(cacheFile, fileKey3, 'deviceA'), { code: 'EIO' })
  failTargets.clear()
  assert.equal(await pool.findReusableAudio('tx:promote-fail', '320k'), null)

  // 4. release rollback on ref index persist failure (multi-ref and last-ref)
  await pool.promoteFromSharedCache(cacheFile, fileKey3, 'deviceA')
  await pool.retain('audio', fileKey3, 'deviceB')
  failTargets.add(refIndexPath)
  await assert.rejects(pool.release('audio', fileKey3, 'deviceA'), { code: 'EIO' })
  failTargets.clear()
  assert.equal(await pool.release('audio', fileKey3, 'deviceA'), false)
  failTargets.add(refIndexPath)
  await assert.rejects(pool.release('audio', fileKey3, 'deviceB'), { code: 'EIO' })
  failTargets.clear()
  // File was already unlinked on the failed persist attempt; retry cleans up index cleanly.
  assert.equal(await pool.release('audio', fileKey3, 'deviceB'), false)
  assert.equal(await pool.findReusableAudio('tx:promote-fail', '320k'), null)

  // 5. setAccountHasPendingTasks rollback on active-accounts persist failure
  failTargets.add(activeAccountsPath)
  await assert.rejects(pool.setAccountHasPendingTasks('deviceZ', true), { code: 'EIO' })
  failTargets.clear()
  assert.deepEqual(pool.getActiveAccounts(), [])
})

test('linkOrCopyAtomic falls back to copyFile on EXDEV, EPERM, ENOTSUP, EOPNOTSUPP, and EMLINK', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-link-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const srcPath = path.join(dir, 'src.flac')
  const payload = Buffer.from('link-fallback-payload')
  await fs.writeFile(srcPath, payload)

  for (const code of ['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK']) {
    const targetPath = path.join(dir, `target-${code}.flac`)
    await linkOrCopyAtomic(srcPath, targetPath, async () => {
      throw Object.assign(new Error(`simulated ${code}`), { code })
    })
    assert.deepEqual(await fs.readFile(targetPath), payload)
  }

  // Non-fallback error must still be rethrown without copying.
  const failTarget = path.join(dir, 'target-EACCES.flac')
  await assert.rejects(
    linkOrCopyAtomic(srcPath, failTarget, async () => {
      throw Object.assign(new Error('simulated EACCES'), { code: 'EACCES' })
    }),
    { code: 'EACCES' }
  )
  await assert.rejects(fs.stat(failTarget), { code: 'ENOENT' })
})
