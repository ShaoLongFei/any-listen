import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { detectTailMoovRange, probeAudioBuffer, probeAudioFile, probeMoovFromTailSlice, validateProbedAudio } from './audioProbe.ts'

/** Build a minimal valid MPEG1 Layer III frame (128kbps or 320kbps, 44.1kHz stereo). */
function makeMp3Frame({ kbps = 128, xingFrames }: { kbps?: 128 | 320; xingFrames?: number } = {}): Uint8Array {
  // MPEG1 (11) Layer III (01) no-CRC (1) => 0xFF 0xFB
  // bitrate index: 128kbps = 9 (0x90), 320kbps = 14 (0xE0); sample rate 44.1kHz = 0 (0x00)
  const frameLen = kbps === 320 ? 1044 : 417
  const buf = new Uint8Array(frameLen)
  buf[0] = 0xff
  buf[1] = 0xfb
  buf[2] = kbps === 320 ? 0xe0 : 0x90
  buf[3] = 0x00 // stereo
  if (xingFrames != null) {
    // MPEG1 stereo side info = 32 bytes -> Xing starts at offset 4 + 32 = 36
    buf.set(Buffer.from('Xing'), 36)
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    dv.setUint32(40, 0x00000001, false) // frames flag
    dv.setUint32(44, xingFrames, false)
  }
  return buf
}

/** Build an ID3v2.3 header with a single UTF-8 TIT2 title frame. */
function makeId3v2Title(title: string): Uint8Array {
  const titleBytes = Buffer.from(title, 'utf8')
  const framePayload = Buffer.concat([Buffer.from([0x03]), titleBytes]) // 0x03 = UTF-8
  const frameHeader = Buffer.alloc(10)
  frameHeader.write('TIT2', 0, 'ascii')
  frameHeader.writeUInt32BE(framePayload.length, 4)
  const body = Buffer.concat([frameHeader, framePayload])
  const size = body.length
  const syncsafe = Buffer.from([
    (size >> 21) & 0x7f,
    (size >> 14) & 0x7f,
    (size >> 7) & 0x7f,
    size & 0x7f,
  ])
  return Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe, body])
}

/** Build a minimal FLAC header (42 bytes) with given sampleRate and durationSec. */
function makeFlacHeader(sampleRate: number, durationSec: number): Uint8Array {
  const totalSamples = BigInt(Math.round(sampleRate * durationSec))
  const buf = new Uint8Array(42)
  buf.set(Buffer.from('fLaC'), 0)
  buf[4] = 0x80 // last metadata block, type 0 (STREAMINFO)
  buf[5] = 0
  buf[6] = 0
  buf[7] = 34 // length 34
  // Bytes 18..25: 20-bit sampleRate | 3-bit ch-1 (1) | 5-bit bps-1 (15) | 36-bit totalSamples
  buf[18] = (sampleRate >> 12) & 0xff
  buf[19] = (sampleRate >> 4) & 0xff
  buf[20] = ((sampleRate & 0x0f) << 4) | (1 << 1) | 0 // channels=2 (1), bps high bit 0
  buf[21] = (15 << 4) | Number((totalSamples >> 32n) & 0x0fn)
  const low32 = Number(totalSamples & 0xffffffffn)
  const dv = new DataView(buf.buffer)
  dv.setUint32(22, low32, false)
  return buf
}

/** Build a minimal MP4/M4A buffer with ftyp + moov(mvhd + udta/meta/ilst/©nam) + mdat. */
function makeM4aBuffer({
  durationSec,
  title,
  moovAtEnd = false,
  mdatBytes = 64,
}: {
  durationSec: number
  title?: string
  moovAtEnd?: boolean
  mdatBytes?: number
}): Buffer {
  const box = (type: string | Buffer, payload: Buffer) => {
    const header = Buffer.alloc(8)
    header.writeUInt32BE(8 + payload.length, 0)
    if (typeof type === 'string') header.write(type, 4, 'latin1')
    else type.copy(header, 4)
    return Buffer.concat([header, payload])
  }
  const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42isom', 'latin1'))
  const timescale = 44100
  const mvhdPayload = Buffer.alloc(100)
  mvhdPayload.writeUInt32BE(timescale, 12)
  mvhdPayload.writeUInt32BE(Math.round(durationSec * timescale), 16)
  const mvhd = box('mvhd', mvhdPayload)

  const moovChildren = [mvhd]
  if (title) {
    const dataPayload = Buffer.concat([Buffer.alloc(8), Buffer.from(title, 'utf8')])
    const dataBox = box('data', dataPayload)
    const namBox = box(Buffer.from([0xa9, 0x6e, 0x61, 0x6d]), dataBox)
    const ilst = box('ilst', namBox)
    const meta = box('meta', Buffer.concat([Buffer.alloc(4), ilst]))
    const udta = box('udta', meta)
    moovChildren.push(udta)
  }
  const moov = box('moov', Buffer.concat(moovChildren))
  const mdat = box('mdat', Buffer.alloc(mdatBytes, 0xaa))
  return moovAtEnd ? Buffer.concat([ftyp, mdat, moov]) : Buffer.concat([ftyp, moov, mdat])
}

/** Build a minimal 44-byte WAV header for 44.1kHz 16-bit stereo PCM. */
function makeWavHeader(durationSec: number): Buffer {
  const byteRate = 44100 * 2 * 2
  const dataSize = Math.round(durationSec * byteRate)
  const buf = Buffer.alloc(44)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVEfmt ', 8, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(44100, 24)
  buf.writeUInt32LE(byteRate, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

test('probeAudioBuffer computes MP3 CBR duration and reads ID3v2 TIT2 title', () => {
  const id3 = makeId3v2Title('防盗链打击音频')
  const f1 = makeMp3Frame({ kbps: 128 })
  const f2 = makeMp3Frame({ kbps: 128 })
  const prefix = Buffer.concat([id3, f1, f2])
  // 60 seconds at 128kbps = 960,000 bytes audio + id3 length
  const info = probeAudioBuffer(prefix, id3.length + 960_000)
  assert.equal(info.fileType, 'mp3')
  assert.equal(info.title, '防盗链打击音频')
  assert.ok(info.durationSec != null && Math.abs(info.durationSec - 60) < 0.5, `expected ~60s, got ${info.durationSec}`)

  // 320kbps 60s VIP clip (~2.4 MB) must still report ~60s duration
  const f320 = Buffer.concat([makeMp3Frame({ kbps: 320 }), makeMp3Frame({ kbps: 320 })])
  const info320 = probeAudioBuffer(f320, 2_400_000)
  assert.ok(info320.durationSec != null && Math.abs(info320.durationSec - 60) < 0.5, `expected ~60s, got ${info320.durationSec}`)
})

test('probeAudioBuffer computes MP3 Xing VBR duration without relying on totalBytes', () => {
  // 228s at 44.1kHz -> ~8728 frames (1152 samples/frame)
  const frame = makeMp3Frame({ kbps: 128, xingFrames: 8728 })
  const info = probeAudioBuffer(frame)
  assert.equal(info.fileType, 'mp3')
  assert.ok(info.durationSec != null && Math.abs(info.durationSec - 228) < 0.5, `expected ~228s, got ${info.durationSec}`)
})

test('probeAudioBuffer parses FLAC STREAMINFO and WAV headers accurately', () => {
  const flac = makeFlacHeader(44100, 60.0)
  const flacInfo = probeAudioBuffer(flac)
  assert.equal(flacInfo.fileType, 'flac')
  assert.ok(flacInfo.durationSec != null && Math.abs(flacInfo.durationSec - 60) < 0.1)

  const wav = makeWavHeader(228)
  const wavInfo = probeAudioBuffer(wav)
  assert.equal(wavInfo.fileType, 'wav')
  assert.ok(wavInfo.durationSec != null && Math.abs(wavInfo.durationSec - 228) < 0.1)
})

test('probeAudioBuffer & probeAudioFile parse faststart and tail-moov M4A duration and title', async (t) => {
  const faststart = makeM4aBuffer({ durationSec: 41.52, title: 'The Way I Still Love You (片段)', moovAtEnd: false })
  const infoFast = probeAudioBuffer(faststart, faststart.length)
  assert.equal(infoFast.fileType, 'm4a')
  assert.equal(infoFast.title, 'The Way I Still Love You (片段)')
  assert.ok(infoFast.durationSec != null && Math.abs(infoFast.durationSec - 41.52) < 0.1)

  const dir = await fs.mkdtemp(join(tmpdir(), 'probe-m4a-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const filePath = join(dir, 'tail.m4a')
  const tailMoov = makeM4aBuffer({ durationSec: 41.52, title: 'The Way I Still Love You (片段)', moovAtEnd: true, mdatBytes: 128 * 1024 })
  await fs.writeFile(filePath, tailMoov)
  const infoTail = await probeAudioFile(filePath)
  assert.equal(infoTail.fileType, 'm4a')
  assert.equal(infoTail.title, 'The Way I Still Love You (片段)')
  assert.ok(infoTail.durationSec != null && Math.abs(infoTail.durationSec - 41.52) < 0.1)
})

test('validateProbedAudio rejects VIP previews, fragment tags, and anti-hotlink stubs while allowing real songs', () => {
  // Migu 41.5s preview of 03:48 song
  assert.ok(
    validateProbedAudio(
      { fileType: 'm4a', durationSec: 41.5, title: 'The Way I Still Love You (片段)' },
      { expectedSeconds: 228, trackName: 'The Way I Still Love You', platform: 'mg' }
    )
  )
  // Fragment title even when expectedSeconds is unknown
  assert.ok(
    validateProbedAudio(
      { fileType: 'm4a', durationSec: 41.5, title: 'The Way I Still Love You (片段)' },
      { expectedSeconds: 0, trackName: 'The Way I Still Love You', platform: 'mg' }
    )
  )
  // Legitimate short clip whose own trackName contains 片段
  assert.equal(
    validateProbedAudio(
      { fileType: 'mp3', durationSec: 18.6, title: 'Nothing On You (Live片段)' },
      { expectedSeconds: 19, trackName: 'Nothing On You (18秒Live片段)', platform: 'kg' }
    ),
    null
  )
  // Anti-hotlink audio always rejected
  assert.ok(
    validateProbedAudio(
      { fileType: 'mp3', durationSec: 11.5, title: '防盗链打击音频' },
      { expectedSeconds: 0, trackName: 'Any Song', platform: 'kw' }
    )
  )
  // QQ 60s and 120s VIP previews rejected
  assert.ok(
    validateProbedAudio(
      { fileType: 'mp3', durationSec: 60.0 },
      { expectedSeconds: 235, trackName: '句号', platform: 'tx' }
    )
  )
  assert.ok(
    validateProbedAudio(
      { fileType: 'mp3', durationSec: 120.3 },
      { expectedSeconds: 263, trackName: '慢性病 (Live)', platform: 'tx' }
    )
  )
  // Legitimate full songs pass (including live cut at 83.5% and 61s BBC news)
  assert.equal(
    validateProbedAudio(
      { fileType: 'm4a', durationSec: 249.8, title: '晴天' },
      { expectedSeconds: 299, trackName: '晴天 (Live)', platform: 'mg' }
    ),
    null
  )
  assert.equal(
    validateProbedAudio(
      { fileType: 'mp3', durationSec: 61.2, title: 'BBC News Item 50' },
      { expectedSeconds: 61, trackName: 'BBC新闻100篇 News Item 50', platform: 'wy' }
    ),
    null
  )
})

test('detectTailMoovRange and probeMoovFromTailSlice locate and parse tail moov for tail-moov M4A', () => {
  const faststart = makeM4aBuffer({ durationSec: 200, title: 'Fast', moovAtEnd: false, mdatBytes: 128 * 1024 })
  assert.equal(detectTailMoovRange(faststart.subarray(0, 64), faststart.length), null)

  const tailMoov = makeM4aBuffer({ durationSec: 41.52, title: 'Tail Song (片段)', moovAtEnd: true, mdatBytes: 128 * 1024 })
  const range = detectTailMoovRange(tailMoov.subarray(0, 64), tailMoov.length)
  assert.ok(range, 'must detect tail moov range from prefix + totalBytes')
  assert.equal(range.end, tailMoov.length - 1)
  assert.ok(range.start > 128 * 1024, 'exact mdat end offset should point directly at moov')

  const tailSlice = tailMoov.subarray(range.start, range.end + 1)
  const probed = probeMoovFromTailSlice(tailSlice)
  assert.equal(probed.fileType, 'm4a')
  assert.equal(probed.title, 'Tail Song (片段)')
  assert.ok(probed.durationSec != null && Math.abs(probed.durationSec - 41.52) < 0.1)

  const paddedSlice = Buffer.concat([Buffer.alloc(37, 0x99), tailSlice])
  const probedPadded = probeMoovFromTailSlice(paddedSlice)
  assert.equal(probedPadded.title, 'Tail Song (片段)')
  assert.ok(probedPadded.durationSec != null && Math.abs(probedPadded.durationSec - 41.52) < 0.1)
})
