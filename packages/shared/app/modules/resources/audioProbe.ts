import fs from 'node:fs/promises'

import { CONTRACT_CONSTANTS } from '../../contracts/generatedConstants'

export interface ProbedAudio {
  fileType?: 'flac' | 'ogg' | 'm4a' | 'wav' | 'mp3'
  durationSec?: number
  title?: string
}

export interface AudioValidationOptions {
  expectedSeconds?: number
  trackName?: string | null
  platform?: string | null
}

const ANTI_HOTLINK_RE = /防盗链/
const FRAGMENT_TAG_RE = /(?:\(|（|\s|^)(?:试听|片段|试听版|铃声版)(?:\)|）|\s|$)/i
const TRACK_NAME_FRAGMENT_RE = /片段|试听|铃声|高潮版/i

// MPEG bitrate tables in kbps: [versionGroup][layerIndex][bitrateIndex]
// versionGroup: 0 = MPEG1, 1 = MPEG2 / MPEG2.5
// layerIndex: 1 = Layer III, 2 = Layer II, 3 = Layer I
const MPEG_BITRATES: Record<number, Record<number, number[]>> = {
  0: {
    3: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  },
  1: {
    3: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  },
}

const MPEG_SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG1
  2: [22050, 24000, 16000], // MPEG2
  0: [11025, 12000, 8000], // MPEG2.5
}

const tagAt = (bytes: Uint8Array, offset: number, value: string): boolean => {
  if (offset < 0 || offset + value.length > bytes.length) return false
  for (let i = 0; i < value.length; i++) {
    if (bytes[offset + i] !== value.charCodeAt(i)) return false
  }
  return true
}

const readU32BE = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0

const readU32LE = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset + 3] << 24) | (bytes[offset + 2] << 16) | (bytes[offset + 1] << 8) | bytes[offset]) >>> 0

export const detectAudioType = (bytes: Uint8Array): ProbedAudio['fileType'] => {
  if (bytes.length < 4) return undefined
  if (tagAt(bytes, 0, 'fLaC')) return 'flac'
  if (tagAt(bytes, 0, 'OggS')) return 'ogg'
  if (bytes.length >= 8 && tagAt(bytes, 4, 'ftyp')) return 'm4a'
  if (bytes.length >= 12 && tagAt(bytes, 0, 'RIFF') && tagAt(bytes, 8, 'WAVE')) return 'wav'
  if (tagAt(bytes, 0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3'
  return undefined
}

const decodeId3Text = (payload: Uint8Array): string => {
  if (!payload.length) return ''
  const encoding = payload[0]
  const data = payload.subarray(1)
  if (!data.length) return ''
  try {
    if (encoding === 0) {
      return Buffer.from(data).toString('latin1').replace(/\0+$/, '').trim()
    }
    if (encoding === 1) {
      if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
        // UTF-16BE -> swap pairs for utf16le decoder
        const swapped = Buffer.alloc(data.length - 2)
        for (let i = 2; i + 1 < data.length; i += 2) {
          swapped[i - 2] = data[i + 1]
          swapped[i - 1] = data[i]
        }
        return swapped.toString('utf16le').replace(/\0+$/, '').trim()
      }
      const start = data.length >= 2 && data[0] === 0xff && data[1] === 0xfe ? 2 : 0
      return Buffer.from(data.subarray(start)).toString('utf16le').replace(/\0+$/, '').trim()
    }
    if (encoding === 2) {
      const swapped = Buffer.alloc(data.length - (data.length % 2))
      for (let i = 0; i + 1 < data.length; i += 2) {
        swapped[i] = data[i + 1]
        swapped[i + 1] = data[i]
      }
      return swapped.toString('utf16le').replace(/\0+$/, '').trim()
    }
    return Buffer.from(data).toString('utf8').replace(/\0+$/, '').trim()
  } catch {
    return ''
  }
}

export const getId3v2Size = (bytes: Uint8Array): number => {
  if (bytes.length < 10 || !tagAt(bytes, 0, 'ID3')) return 0
  const flags = bytes[5]
  const syncsafe = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f)
  const footer = (flags & 0x10) !== 0 ? 10 : 0
  return 10 + syncsafe + footer
}

const parseId3v2Title = (bytes: Uint8Array, tagEnd: number): string | undefined => {
  if (bytes.length < 10 || !tagAt(bytes, 0, 'ID3')) return undefined
  const majorVersion = bytes[3]
  const limit = Math.min(bytes.length, tagEnd)
  let pos = 10
  // Skip extended header if present
  if ((bytes[5] & 0x40) !== 0 && pos + 4 <= limit) {
    const extSize = majorVersion >= 4
      ? ((bytes[pos] & 0x7f) << 21) | ((bytes[pos + 1] & 0x7f) << 14) | ((bytes[pos + 2] & 0x7f) << 7) | (bytes[pos + 3] & 0x7f)
      : readU32BE(bytes, pos) + 4
    pos += extSize
  }
  while (pos + 10 <= limit) {
    if (bytes[pos] === 0) break
    const frameId = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3])
    const frameSize = majorVersion >= 4
      ? ((bytes[pos + 4] & 0x7f) << 21) | ((bytes[pos + 5] & 0x7f) << 14) | ((bytes[pos + 6] & 0x7f) << 7) | (bytes[pos + 7] & 0x7f)
      : readU32BE(bytes, pos + 4)
    if (frameSize <= 0 || pos + 10 + frameSize > limit) break
    if (frameId === 'TIT2') {
      const title = decodeId3Text(bytes.subarray(pos + 10, pos + 10 + frameSize))
      return title || undefined
    }
    pos += 10 + frameSize
  }
  return undefined
}

interface MpegFrameHeader {
  versionId: number
  layer: number
  bitrateBps: number
  sampleRate: number
  samplesPerFrame: number
  frameLength: number
  channelMode: number
}

const parseMpegFrameHeader = (bytes: Uint8Array, offset: number): MpegFrameHeader | null => {
  if (offset + 4 > bytes.length) return null
  if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) return null
  const versionId = (bytes[offset + 1] >> 3) & 0x03
  const layer = (bytes[offset + 1] >> 1) & 0x03
  const bitrateIdx = (bytes[offset + 2] >> 4) & 0x0f
  const sampleRateIdx = (bytes[offset + 2] >> 2) & 0x03
  const padding = (bytes[offset + 2] >> 1) & 0x01
  const channelMode = (bytes[offset + 3] >> 6) & 0x03

  if (versionId === 1 || layer === 0 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) return null
  const versionGroup = versionId === 3 ? 0 : 1
  const kbps = MPEG_BITRATES[versionGroup]?.[layer]?.[bitrateIdx]
  const sampleRate = MPEG_SAMPLE_RATES[versionId]?.[sampleRateIdx]
  if (!kbps || !sampleRate) return null

  const bitrateBps = kbps * 1000
  let samplesPerFrame: number
  let frameLength: number
  if (layer === 3) {
    samplesPerFrame = 384
    frameLength = Math.floor((12 * bitrateBps) / sampleRate + padding) * 4
  } else if (layer === 2) {
    samplesPerFrame = 1152
    frameLength = Math.floor((144 * bitrateBps) / sampleRate) + padding
  } else {
    samplesPerFrame = versionId === 3 ? 1152 : 576
    frameLength = Math.floor(((versionId === 3 ? 144 : 72) * bitrateBps) / sampleRate) + padding
  }
  if (frameLength < 24) return null
  return { versionId, layer, bitrateBps, sampleRate, samplesPerFrame, frameLength, channelMode }
}

const probeMp3 = (bytes: Uint8Array, totalBytes?: number): ProbedAudio => {
  const id3Size = getId3v2Size(bytes)
  const title = id3Size > 0 ? parseId3v2Title(bytes, id3Size) : undefined
  const scanStart = id3Size
  const scanEnd = Math.min(bytes.length - 4, scanStart + 8192)

  for (let pos = scanStart; pos <= scanEnd; pos++) {
    const hdr = parseMpegFrameHeader(bytes, pos)
    if (!hdr) continue
    // If enough bytes exist in buffer, verify next frame sync to avoid false positives in garbage padding
    if (pos + hdr.frameLength + 4 <= bytes.length) {
      if (!parseMpegFrameHeader(bytes, pos + hdr.frameLength)) continue
    }
    // Check Xing / Info VBR header
    const isMono = hdr.channelMode === 3
    const sideInfo = hdr.versionId === 3 ? (isMono ? 17 : 32) : (isMono ? 9 : 17)
    const xingOff = pos + 4 + sideInfo
    if (xingOff + 12 <= bytes.length && (tagAt(bytes, xingOff, 'Xing') || tagAt(bytes, xingOff, 'Info'))) {
      const flags = readU32BE(bytes, xingOff + 4)
      if ((flags & 0x01) !== 0) {
        const frames = readU32BE(bytes, xingOff + 8)
        if (frames > 0) {
          return { fileType: 'mp3', durationSec: (frames * hdr.samplesPerFrame) / hdr.sampleRate, title }
        }
      }
    }
    // Check VBRI header
    const vbriOff = pos + 36
    if (vbriOff + 18 <= bytes.length && tagAt(bytes, vbriOff, 'VBRI')) {
      const frames = readU32BE(bytes, vbriOff + 14)
      if (frames > 0) {
        return { fileType: 'mp3', durationSec: (frames * hdr.samplesPerFrame) / hdr.sampleRate, title }
      }
    }
    // CBR duration from totalBytes
    if (totalBytes && totalBytes > pos) {
      return { fileType: 'mp3', durationSec: ((totalBytes - pos) * 8) / hdr.bitrateBps, title }
    }
    return { fileType: 'mp3', title }
  }
  return { fileType: 'mp3', title }
}

const probeFlac = (bytes: Uint8Array): ProbedAudio => {
  if (bytes.length < 42) return { fileType: 'flac' }
  const blockType = bytes[4] & 0x7f
  if (blockType !== 0) return { fileType: 'flac' }
  const sampleRate = (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4)
  if (!sampleRate) return { fileType: 'flac' }
  const high4 = bytes[21] & 0x0f
  const low32 = readU32BE(bytes, 22)
  const totalSamples = high4 * 0x100000000 + low32
  if (totalSamples <= 0) return { fileType: 'flac' }
  return { fileType: 'flac', durationSec: totalSamples / sampleRate }
}

const probeWav = (bytes: Uint8Array): ProbedAudio => {
  if (bytes.length < 44) return { fileType: 'wav' }
  let pos = 12
  let byteRate = 0
  let dataSize = 0
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3])
    const size = readU32LE(bytes, pos + 4)
    if (id === 'fmt ' && pos + 8 + 12 <= bytes.length) {
      byteRate = readU32LE(bytes, pos + 16)
    } else if (id === 'data') {
      dataSize = size
      break
    }
    const step = 8 + size + (size % 2)
    if (step <= 8) break
    pos += step
  }
  if (byteRate > 0 && dataSize > 0) {
    return { fileType: 'wav', durationSec: dataSize / byteRate }
  }
  return { fileType: 'wav' }
}

const parseMoovPayload = (buf: Uint8Array, start: number, end: number): { durationSec?: number; title?: string } => {
  let durationSec: number | undefined
  let title: string | undefined

  const walk = (from: number, to: number, depth: number) => {
    if (depth > 8) return
    let pos = from
    while (pos + 8 <= to) {
      let boxSize = readU32BE(buf, pos)
      let headerLen = 8
      if (boxSize === 1 && pos + 16 <= to) {
        const hi = readU32BE(buf, pos + 8)
        const lo = readU32BE(buf, pos + 12)
        boxSize = hi * 0x100000000 + lo
        headerLen = 16
      } else if (boxSize === 0) {
        boxSize = to - pos
      }
      if (boxSize < headerLen || pos + boxSize > to) break
      const b0 = buf[pos + 4], b1 = buf[pos + 5], b2 = buf[pos + 6], b3 = buf[pos + 7]
      const payloadStart = pos + headerLen
      const payloadEnd = pos + boxSize

      // mvhd
      if (b0 === 0x6d && b1 === 0x76 && b2 === 0x68 && b3 === 0x64) {
        const version = buf[payloadStart]
        if (version === 0 && payloadStart + 20 <= payloadEnd) {
          const timescale = readU32BE(buf, payloadStart + 12)
          const duration = readU32BE(buf, payloadStart + 16)
          if (timescale > 0 && duration > 0) durationSec = duration / timescale
        } else if (version === 1 && payloadStart + 32 <= payloadEnd) {
          const timescale = readU32BE(buf, payloadStart + 20)
          const hi = readU32BE(buf, payloadStart + 24)
          const lo = readU32BE(buf, payloadStart + 28)
          const duration = hi * 0x100000000 + lo
          if (timescale > 0 && duration > 0) durationSec = duration / timescale
        }
      } else if (b0 === 0x75 && b1 === 0x64 && b2 === 0x74 && b3 === 0x61) {
        // udta
        walk(payloadStart, payloadEnd, depth + 1)
      } else if (b0 === 0x6d && b1 === 0x65 && b2 === 0x74 && b3 === 0x61) {
        // meta (FullBox: 4 bytes version+flags before children)
        if (payloadStart + 4 < payloadEnd) walk(payloadStart + 4, payloadEnd, depth + 1)
      } else if (b0 === 0x69 && b1 === 0x6c && b2 === 0x73 && b3 === 0x74) {
        // ilst
        walk(payloadStart, payloadEnd, depth + 1)
      } else if (b0 === 0xa9 && b1 === 0x6e && b2 === 0x61 && b3 === 0x6d) {
        // ©nam -> data box
        let dPos = payloadStart
        while (dPos + 8 <= payloadEnd) {
          const dSize = readU32BE(buf, dPos)
          if (dSize < 16 || dPos + dSize > payloadEnd) break
          if (tagAt(buf, dPos + 4, 'data')) {
            const text = Buffer.from(buf.subarray(dPos + 16, dPos + dSize)).toString('utf8').replace(/\0+$/, '').trim()
            if (text) title = text
            break
          }
          dPos += dSize
        }
      }
      pos += boxSize
    }
  }
  walk(start, end, 0)
  return { durationSec, title }
}

const probeM4aBuffer = (bytes: Uint8Array): ProbedAudio => {
  let pos = 0
  while (pos + 8 <= bytes.length) {
    let boxSize = readU32BE(bytes, pos)
    let headerLen = 8
    if (boxSize === 1 && pos + 16 <= bytes.length) {
      boxSize = readU32BE(bytes, pos + 8) * 0x100000000 + readU32BE(bytes, pos + 12)
      headerLen = 16
    } else if (boxSize === 0) {
      boxSize = bytes.length - pos
    }
    if (boxSize < headerLen) break
    if (tagAt(bytes, pos + 4, 'moov')) {
      if (pos + boxSize > bytes.length) break
      const parsed = parseMoovPayload(bytes, pos + headerLen, pos + boxSize)
      return { fileType: 'm4a', ...parsed }
    }
    if (pos + boxSize > bytes.length) break
    pos += boxSize
  }
  return { fileType: 'm4a' }
}

const DEFAULT_FALLBACK_TAIL_BYTES: number = CONTRACT_CONSTANTS.audioValidation.fallbackTailMoovBytes
const DEFAULT_MAX_TAIL_MOOV_BYTES: number = CONTRACT_CONSTANTS.audioValidation.maxTailMoovBytes

/**
 * Inspect an M4A/MP4 prefix together with known total byte size.
 * Returns the byte range `{ start, end }` (inclusive) to fetch in parallel when `moov`
 * appears to live at the end of the file (tail-moov), or `null` for faststart / non-M4A.
 */
export const detectTailMoovRange = (
  prefix: Uint8Array,
  totalBytes: number,
  maxTailBytes: number = DEFAULT_MAX_TAIL_MOOV_BYTES
): { start: number; end: number } | null => {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 64 || detectAudioType(prefix) !== 'm4a') {
    return null
  }
  let pos = 0
  for (let steps = 0; steps < 16 && pos + 8 <= prefix.length; steps++) {
    let boxSize = readU32BE(prefix, pos)
    let headerLen = 8
    if (boxSize === 1) {
      if (pos + 16 > prefix.length) break
      boxSize = readU32BE(prefix, pos + 8) * 0x100000000 + readU32BE(prefix, pos + 12)
      headerLen = 16
    } else if (boxSize === 0) {
      boxSize = totalBytes - pos
    }
    if (boxSize < headerLen) break
    if (tagAt(prefix, pos + 4, 'moov')) {
      return null // Faststart: moov is already at the beginning.
    }
    if (tagAt(prefix, pos + 4, 'mdat')) {
      const mdatEnd = pos + boxSize
      if (mdatEnd > pos && mdatEnd < totalBytes) {
        const tailLen = totalBytes - mdatEnd
        if (tailLen > 0 && tailLen <= maxTailBytes) {
          return { start: mdatEnd, end: totalBytes - 1 }
        }
        return null
      }
      return null
    }
    // Small leading box (ftyp / free / wide / skip): advance if within prefix.
    if (pos + boxSize <= prefix.length) {
      pos += boxSize
      continue
    }
    break
  }
  // Could not see moov in prefix; request a bounded fallback tail window if file is larger than prefix.
  if (totalBytes > prefix.length + 1024) {
    const start = Math.max(0, totalBytes - Math.min(DEFAULT_FALLBACK_TAIL_BYTES, maxTailBytes))
    return { start, end: totalBytes - 1 }
  }
  return null
}

/**
 * Locate and parse a `moov` box inside a tail slice fetched via HTTP Range.
 * Works both when the slice starts directly on `moov` and when it contains preceding `mdat` bytes.
 */
export const probeMoovFromTailSlice = (tailSlice: Uint8Array): ProbedAudio => {
  if (tailSlice.length < 16) return { fileType: 'm4a' }
  // Fast path: walk top-level boxes from offset 0 (when exact mdatEnd offset was fetched).
  const direct = probeM4aBuffer(tailSlice)
  if (direct.durationSec != null || direct.title != null) return direct

  // Fallback scan: find a valid `moov` box header anywhere in the tail window.
  for (let i = 0; i + 8 <= tailSlice.length; i++) {
    if (
      tailSlice[i + 4] !== 0x6d ||
      tailSlice[i + 5] !== 0x6f ||
      tailSlice[i + 6] !== 0x6f ||
      tailSlice[i + 7] !== 0x76
    ) {
      continue
    }
    let boxSize = readU32BE(tailSlice, i)
    let headerLen = 8
    if (boxSize === 1 && i + 16 <= tailSlice.length) {
      boxSize = readU32BE(tailSlice, i + 8) * 0x100000000 + readU32BE(tailSlice, i + 12)
      headerLen = 16
    } else if (boxSize === 0) {
      boxSize = tailSlice.length - i
    }
    if (boxSize >= headerLen + 16 && i + boxSize <= tailSlice.length) {
      const parsed = parseMoovPayload(tailSlice, i + headerLen, i + boxSize)
      if (parsed.durationSec != null || parsed.title != null) {
        return { fileType: 'm4a', ...parsed }
      }
    }
  }
  return { fileType: 'm4a' }
}

export const probeAudioBuffer = (bytes: Uint8Array, totalBytes?: number): ProbedAudio => {
  const fileType = detectAudioType(bytes)
  if (!fileType) return {}
  if (fileType === 'mp3') return probeMp3(bytes, totalBytes)
  if (fileType === 'flac') return probeFlac(bytes)
  if (fileType === 'wav') return probeWav(bytes)
  if (fileType === 'm4a') return probeM4aBuffer(bytes)
  return { fileType }
}

/**
 * Inspect a completed audio file on disk with bounded I/O (<64 KiB head, plus tail moov seek for M4A).
 */
export const probeAudioFile = async (filePath: string): Promise<ProbedAudio> => {
  const fh = await fs.open(filePath, 'r')
  try {
    const stat = await fh.stat()
    const totalBytes = stat.size
    if (totalBytes < 12) return {}
    const headLen = Math.min(64 * 1024, totalBytes)
    const head = Buffer.alloc(headLen)
    const { bytesRead } = await fh.read(head, 0, headLen, 0)
    const headSlice = head.subarray(0, bytesRead)
    const probed = probeAudioBuffer(headSlice, totalBytes)
    if (probed.fileType !== 'm4a' || (probed.durationSec != null && probed.title != null)) {
      return probed
    }
    // Walk top-level MP4 boxes via random-access seeks to locate tail moov (capped at 512 KiB).
    const hdrBuf = Buffer.alloc(16)
    let offset = 0
    for (let steps = 0; steps < 64 && offset + 8 <= totalBytes; steps++) {
      const readLen = Math.min(16, totalBytes - offset)
      const r = await fh.read(hdrBuf, 0, readLen, offset)
      if (r.bytesRead < 8) break
      let boxSize = readU32BE(hdrBuf, 0)
      let headerLen = 8
      if (boxSize === 1 && r.bytesRead >= 16) {
        boxSize = readU32BE(hdrBuf, 8) * 0x100000000 + readU32BE(hdrBuf, 12)
        headerLen = 16
      } else if (boxSize === 0) {
        boxSize = totalBytes - offset
      }
      if (boxSize < headerLen || offset + boxSize > totalBytes) break
      if (tagAt(hdrBuf, 4, 'moov')) {
        const payloadLen = boxSize - headerLen
        if (payloadLen > 0 && payloadLen <= 512 * 1024) {
          const moovBuf = Buffer.alloc(payloadLen)
          const mr = await fh.read(moovBuf, 0, payloadLen, offset + headerLen)
          const parsed = parseMoovPayload(moovBuf, 0, mr.bytesRead)
          return {
            fileType: 'm4a',
            durationSec: parsed.durationSec ?? probed.durationSec,
            title: parsed.title ?? probed.title,
          }
        }
        break
      }
      offset += boxSize
    }
    return probed
  } finally {
    await fh.close()
  }
}

/**
 * Returns a rejection reason string when probed audio looks like a VIP preview, trial fragment,
 * or anti-hotlink placeholder; returns null when valid or inconclusive.
 */
export const validateProbedAudio = (
  info: ProbedAudio,
  options: AudioValidationOptions = {}
): string | null => {
  const title = (info.title ?? '').trim()
  if (title && ANTI_HOTLINK_RE.test(title)) {
    return 'Rejected anti-hotlink placeholder audio'
  }
  const trackName = (options.trackName ?? '').trim()
  if (title && FRAGMENT_TAG_RE.test(title) && !TRACK_NAME_FRAGMENT_RE.test(trackName)) {
    return 'Rejected preview/fragment audio tag'
  }
  const expected = options.expectedSeconds ?? 0
  const actual = info.durationSec ?? 0
  if (expected >= 60 && actual > 0) {
    const platform = (options.platform ?? '').toLowerCase()
    const minRatio = platform === 'tx' || platform === 'mg' ? 0.75 : 0.72
    if (actual < expected * minRatio) {
      return `Audio duration (${actual.toFixed(1)}s) shorter than expected track duration (${expected}s)`
    }
    if (expected >= 95 && actual <= 62) {
      return `Audio duration (${actual.toFixed(1)}s) looks like a 60s VIP trial clip for ${expected}s track`
    }
  }
  return null
}
