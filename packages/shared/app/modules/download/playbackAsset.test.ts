import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { setAccountScopeProvider } from '../../common/accountScope'
import { GlobalDownloadFilePool } from './filePool'
import {
  buildDownloadAssetUrl,
  clearDownloadTrackMissing,
  isDownloadTrackMissing,
  proxyDownloadAsset,
  resolveDownloadedCoverUrl,
  resolveDownloadedPlaybackUrl,
  serveDownloadAsset,
  setDownloadAssetRuntime,
} from './playbackAsset'
import { proxyServerState } from '../proxyServer/state'

const readStreamText = async (body: NodeJS.ReadableStream | undefined): Promise<string> => {
  if (!body) return ''
  const chunks: Buffer[] = []
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

const makeTrack = (source = 'wy', musicId = '101'): AnyListen.Music.MusicInfo =>
  ({
    id: `${source}_${musicId}`,
    name: 'Test Song',
    singer: 'Test Artist',
    interval: '03:00',
    meta: {
      source,
      musicId,
      albumName: 'Test Album',
      createTime: 0,
      updateTime: 0,
      picUrl: 'https://example.com/cover.jpg',
    },
  }) as unknown as AnyListen.Music.MusicInfo

test('Review Focus #1 & #4: serves HTTP 206 Range for valid audio/cover, blocks path traversal, and falls back when file missing', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-asset-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.mkdir(path.join(dir, 'audio'), { recursive: true })
  await fs.mkdir(path.join(dir, 'covers'), { recursive: true })
  const validKey = 'abcdef0123456789abcdef0123456789.mp3'
  const coverKey = '1234567890abcdef1234567890abcdef.jpg'
  await fs.writeFile(path.join(dir, 'audio', validKey), Buffer.from('0123456789abcdef'))
  await fs.writeFile(path.join(dir, 'covers', coverKey), Buffer.from('jpgdata'))

  // Full 200 response
  const r200 = await serveDownloadAsset(dir, 'audio', validKey, {})
  assert.equal(r200?.statusCode, 200)
  assert.equal(r200?.headers['accept-ranges'], 'bytes')
  assert.equal(r200?.headers['content-length'], '16')
  assert.equal(r200?.headers['cache-control'], 'private, no-cache')
  assert.equal(r200?.headers['content-range'], undefined)
  assert.equal(await readStreamText(r200?.body), '0123456789abcdef')

  // Valid range request -> 206 Partial Content
  const r206 = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=4-9' })
  assert.equal(r206?.statusCode, 206)
  assert.equal(r206?.headers['content-range'], 'bytes 4-9/16')
  assert.equal(r206?.headers['content-length'], '6')
  assert.equal(await readStreamText(r206?.body), '456789')

  // End beyond EOF clamps to file end
  const rClamp = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=10-99' })
  assert.equal(rClamp?.statusCode, 206)
  assert.equal(rClamp?.headers['content-range'], 'bytes 10-15/16')
  assert.equal(await readStreamText(rClamp?.body), 'abcdef')

  // Suffix range
  const rSuffix = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=-4' })
  assert.equal(rSuffix?.statusCode, 206)
  assert.equal(rSuffix?.headers['content-range'], 'bytes 12-15/16')
  assert.equal(await readStreamText(rSuffix?.body), 'cdef')

  // Out-of-range / invalid ranges -> 416
  const r416Start = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=16-' })
  assert.equal(r416Start?.statusCode, 416)
  assert.equal(r416Start?.headers['content-range'], 'bytes */16')
  assert.equal(r416Start?.body, undefined)

  const r416ZeroSuffix = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=-0' })
  assert.equal(r416ZeroSuffix?.statusCode, 416)
  assert.equal(r416ZeroSuffix?.headers['content-range'], 'bytes */16')

  const r416Inverted = await serveDownloadAsset(dir, 'audio', validKey, { range: 'bytes=9-4' })
  assert.equal(r416Inverted?.statusCode, 416)
  assert.equal(r416Inverted?.headers['content-range'], 'bytes */16')

  // Cover route maps 'cover' -> <root>/covers/<fileKey>
  const rCover = await serveDownloadAsset(dir, 'cover', coverKey, {})
  assert.equal(rCover?.statusCode, 200)
  assert.equal(await readStreamText(rCover?.body), 'jpgdata')

  // Traversal & invalid kind -> null
  assert.equal(await serveDownloadAsset(dir, 'audio', '../secret.db', {}), null)
  assert.equal(await serveDownloadAsset(dir, 'audio', '..%2Fsecret.db', {}), null)
  assert.equal(await serveDownloadAsset(dir, 'audio', '%2e%2e/secret.db', {}), null)
  assert.equal(await serveDownloadAsset(dir, 'audio', `audio/${validKey}`, {}), null)
  assert.equal(await serveDownloadAsset(dir, 'etc', validKey, {}), null)
  assert.equal(await serveDownloadAsset(dir, 'covers', coverKey, {}), null)

  // Non-allowlisted and cross-kind extensions -> null even if file exists on disk
  for (const badAudioExt of ['db', 'html', 'svg', 'js', 'txt', 'jpg']) {
    const badKey = `22222222222222222222222222222222.${badAudioExt}`
    await fs.writeFile(path.join(dir, 'audio', badKey), Buffer.from('nope'))
    assert.equal(await serveDownloadAsset(dir, 'audio', badKey, {}), null)
  }
  for (const badCoverExt of ['db', 'html', 'svg', 'js', 'txt', 'mp3']) {
    const badKey = `33333333333333333333333333333333.${badCoverExt}`
    await fs.writeFile(path.join(dir, 'covers', badKey), Buffer.from('nope'))
    assert.equal(await serveDownloadAsset(dir, 'cover', badKey, {}), null)
  }
  const avifKey = '44444444444444444444444444444444.avif'
  await fs.writeFile(path.join(dir, 'covers', avifKey), Buffer.from('avif-data'))
  assert.equal((await serveDownloadAsset(dir, 'cover', avifKey, {}))?.statusCode, 200)

  // Symlink escaping asset root -> null
  const secretPath = path.join(dir, 'secret.txt')
  const symlinkKey = 'fedcba9876543210fedcba9876543210.mp3'
  await fs.writeFile(secretPath, Buffer.from('secret'))
  await fs.symlink(secretPath, path.join(dir, 'audio', symlinkKey))
  assert.equal(await serveDownloadAsset(dir, 'audio', symlinkKey, {}), null)

  // Empty file -> null
  const emptyKey = '11111111111111111111111111111111.mp3'
  await fs.writeFile(path.join(dir, 'audio', emptyKey), Buffer.alloc(0))
  assert.equal(await serveDownloadAsset(dir, 'audio', emptyKey, {}), null)

  // Missing physical file -> returns null so playback falls back to online resolver
  assert.equal(await serveDownloadAsset(dir, 'audio', '00000000000000000000000000000000.mp3', {}), null)
})

test('resolveDownloadedPlaybackUrl and resolveDownloadedCoverUrl handle uninitialized, valid hit, and missing physical file fallback', async (t) => {
  const prevBaseUrl = proxyServerState.proxyBaseUrl
  t.after(() => {
    setDownloadAssetRuntime(null)
    proxyServerState.proxyBaseUrl = prevBaseUrl
  })

  const track = makeTrack('wy', '101')
  setDownloadAssetRuntime(null)
  assert.equal(await proxyDownloadAsset('audio', 'abcdef0123456789abcdef0123456789.mp3', {}), null)
  assert.equal(await resolveDownloadedPlaybackUrl(track), null)
  assert.equal(await resolveDownloadedCoverUrl(track), null)

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'al-dl-resolve-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const filePool = new GlobalDownloadFilePool(dir)
  await filePool.init()

  const audioKey = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.flac'
  const coverKey = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png'
  await fs.writeFile(path.join(dir, 'audio', audioKey), Buffer.from('flac-bytes'))
  await fs.writeFile(path.join(dir, 'covers', coverKey), Buffer.from('png-bytes'))

  const records = new Map<string, AnyListen.DownloadV2.DownloadedTrackRecord>()
  const warnings: string[] = []
  setDownloadAssetRuntime({
    filePool,
    db: {
      dlGetTrack: (trackKey) => records.get(trackKey) ?? null,
    },
    warn: (msg) => warnings.push(msg),
  })

  records.set('wy:101', {
    trackKey: 'wy:101',
    musicId: 'wy_101',
    source: 'wy',
    name: 'Test Song',
    singer: 'Test Artist',
    trackJson: JSON.stringify(track),
    isSingle: true,
    requestedQuality: 'flac',
    actualQuality: 'flac',
    audioFileKey: audioKey,
    audioExt: 'flac',
    audioSizeBytes: 10,
    coverFileKey: coverKey,
    coverUrl: 'https://example.com/cover.jpg',
    hasLyric: false,
    downloadedAt: 1,
    updatedAt: 1,
  })

  proxyServerState.proxyBaseUrl = '/p_static'
  const desktopUrl = await resolveDownloadedPlaybackUrl(track)
  assert.deepEqual(desktopUrl, {
    url: `al-ps-host:/download-asset/audio/${audioKey}`,
    quality: 'flac',
  })
  assert.equal(await resolveDownloadedCoverUrl(track), `al-ps-host:/download-asset/cover/${coverKey}`)

  proxyServerState.proxyBaseUrl = '/api/p_static'
  assert.equal(buildDownloadAssetUrl('audio', audioKey), `al-ps-host:/api/download-asset/audio/${audioKey}`)
  assert.equal(await resolveDownloadedCoverUrl(track), `al-ps-host:/api/download-asset/cover/${coverKey}`)

  const proxied = await proxyDownloadAsset('audio', audioKey, { range: 'bytes=0-3' })
  assert.equal(proxied?.statusCode, 206)
  assert.equal(await readStreamText(proxied?.body), 'flac')

  // Delete physical files on disk while DB record remains -> mark stale, warn once, return null
  await fs.unlink(path.join(dir, 'audio', audioKey))
  await fs.unlink(path.join(dir, 'covers', coverKey))
  assert.equal(isDownloadTrackMissing('__default__', 'wy:101'), false)
  assert.equal(await resolveDownloadedPlaybackUrl(track), null)
  assert.equal(await resolveDownloadedPlaybackUrl(track), null)
  assert.equal(await resolveDownloadedCoverUrl(track), null)
  assert.equal(await resolveDownloadedCoverUrl(track), null)
  assert.equal(isDownloadTrackMissing('__default__', 'wy:101'), true)
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /audio/i)
  assert.match(warnings[1], /cover/i)

  // Missing marker is per-scope and clears cleanly on restore/re-download
  let activeScope = 'device-b'
  setAccountScopeProvider({
    getScope: () => activeScope,
    runInScope: (_scope, fn) => fn(),
  })
  t.after(() => setAccountScopeProvider(null))
  assert.equal(isDownloadTrackMissing('device-b', 'wy:101'), false)
  assert.equal(await resolveDownloadedPlaybackUrl(track), null)
  assert.equal(isDownloadTrackMissing('device-b', 'wy:101'), true)
  assert.equal(warnings.length, 3)

  clearDownloadTrackMissing('device-b', 'wy:101')
  assert.equal(isDownloadTrackMissing('device-b', 'wy:101'), false)
  assert.equal(isDownloadTrackMissing('__default__', 'wy:101'), true)

  // Restoring the audio file clears missing state for the active scope
  activeScope = '__default__'
  await fs.writeFile(path.join(dir, 'audio', audioKey), Buffer.from('restored'))
  const restored = await resolveDownloadedPlaybackUrl(track)
  assert.equal(restored?.url, `al-ps-host:/api/download-asset/audio/${audioKey}`)
  assert.equal(isDownloadTrackMissing('__default__', 'wy:101'), false)
})
