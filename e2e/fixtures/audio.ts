/**
 * Pure-Node deterministic MPEG-1 Layer 3 (MP3) audio fixture generator.
 *
 * Generates valid CBR 128 kbps / 44.1 kHz MP3 buffers with an ID3v2.3 TIT2 frame
 * and valid silent MPEG-1 Layer 3 frames so that:
 * - Any Listen's `audioProbe` recognizes `fileType: 'mp3'`, accurate duration, and title.
 * - Chromium's native `<audio>` decoder decodes, plays, and seeks cleanly across
 *   arbitrary timestamps without decode errors or external media dependencies.
 * - Buffer size (~1.2 MiB for 75s) is large enough for Chromium to issue real
 *   HTTP `206 Partial Content` Range requests on initial stream and seek.
 */

const MPEG1_L3_128K_44100_HEADER = Buffer.from([0xff, 0xfb, 0x90, 0xc4])
const FRAME_BYTES = 417 // floor(144 * 128000 / 44100) + 0
const SAMPLES_PER_FRAME = 1152
const SAMPLE_RATE = 44100

function encodeSyncsafe32(value: number): Buffer {
  const buf = Buffer.alloc(4)
  buf[0] = (value >> 21) & 0x7f
  buf[1] = (value >> 14) & 0x7f
  buf[2] = (value >> 7) & 0x7f
  buf[3] = value & 0x7f
  return buf
}

function buildId3v2TitleTag(title: string): Buffer {
  // ID3v2.3 with ISO-8859-1 encoding (0x00) for clean ASCII compatibility across FFmpeg/Chromium & audioProbe.
  const textBytes = Buffer.from(title, 'latin1')
  const payload = Buffer.concat([Buffer.from([0x00]), textBytes])
  const frameHeader = Buffer.alloc(10)
  frameHeader.write('TIT2', 0, 'ascii')
  frameHeader.writeUInt32BE(payload.length, 4)
  frameHeader.writeUInt16BE(0, 8)

  const body = Buffer.concat([frameHeader, payload])
  const header = Buffer.alloc(10)
  header.write('ID3', 0, 'ascii')
  header[3] = 3 // ID3v2.3
  header[4] = 0
  header[5] = 0
  encodeSyncsafe32(body.length).copy(header, 6)
  return Buffer.concat([header, body])
}

export interface GeneratedMp3 {
  buffer: Buffer
  durationSec: number
  frameCount: number
}

const mp3Cache = new Map<string, GeneratedMp3>()

export function createDeterministicMp3(title: string, durationSec = 75): GeneratedMp3 {
  const cacheKey = `${title}::${durationSec}`
  const cached = mp3Cache.get(cacheKey)
  if (cached) return cached

  const frameCount = Math.max(40, Math.ceil((durationSec * SAMPLE_RATE) / SAMPLES_PER_FRAME))
  const id3 = buildId3v2TitleTag(title)
  const singleFrame = Buffer.alloc(FRAME_BYTES)
  MPEG1_L3_128K_44100_HEADER.copy(singleFrame, 0)

  const buffer = Buffer.alloc(id3.length + frameCount * FRAME_BYTES)
  id3.copy(buffer, 0)
  for (let i = 0; i < frameCount; i++) {
    singleFrame.copy(buffer, id3.length + i * FRAME_BYTES)
  }

  const actualDurationSec = (frameCount * SAMPLES_PER_FRAME) / SAMPLE_RATE
  const result: GeneratedMp3 = { buffer, durationSec: actualDurationSec, frameCount }
  mp3Cache.set(cacheKey, result)
  return result
}

// Minimal valid 1x1 RGB PNG (67 bytes) so both browser <img> and DownloadEnricher cover caching succeed cleanly.
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGNg+M/wHwAEAQH/3Q2/5AAAAABJRU5ErkJggg==',
  'base64'
)

export function createDeterministicCoverPng(): Buffer {
  return VALID_1X1_PNG
}
