import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  buildTrackIdFromMusicInfo,
  canonicalizeTrackId,
  isCanonicalTrackId,
  parseTrackId,
} from '../common/trackId.ts'
import { buildTrackKey } from '../../view-main/src/modules/download/trackKey.ts'
import { buildDownloadTrackKey, qualityFallbackChain } from '../app/modules/download/quality.ts'
import { mergePlatformHotComments } from '../app/modules/resources/commentAggregate.ts'
import { detectAudioType, detectTailMoovRange } from '../app/modules/resources/audioProbe.ts'
import { isAllowedMime, minExpectedAudioBytes, parseIntervalSeconds } from '../app/modules/resources/race.ts'
import {
  computeBackoffCooldownMs,
  emptySourceStats,
  scoreSource,
  selectSourceCandidates,
  type SourceCandidate,
  type SourceStats,
} from '../app/modules/resources/sourceScore.ts'
import {
  decayWeight,
  isNoiseTrack,
  normalizeText,
  normalizeTitle,
  primaryArtist,
  splitArtists,
  trackFingerprint,
} from '../app/modules/roam/normalize.ts'
import { ROUTE_QUOTAS } from '../app/modules/roam/scorer.ts'
import {
  checkGeneratedConstants,
  renderDartConstants,
  renderTsConstants,
  syncGeneratedConstants,
} from './sync-constants.mjs'

const contractsDir = path.dirname(fileURLToPath(import.meta.url))
const constantsPath = path.join(contractsDir, 'constants.json')
const fixturesDir = path.join(contractsDir, 'fixtures')
const tsGeneratedRel = 'packages/shared/common/generatedConstants.ts'
const dartGeneratedRel = 'packages/mobile/lib/core/contracts/generated_constants.dart'

const loadFixture = <T>(filename: string): T =>
  JSON.parse(fs.readFileSync(path.join(fixturesDir, filename), 'utf8')) as T

const decodeBase64 = (b64: string): Uint8Array => Uint8Array.from(Buffer.from(b64, 'base64'))

// ---------- Sync / Freshness & Tamper Guards ----------

test('generated TS and Dart contract constants are in sync with constants.json', () => {
  const result = checkGeneratedConstants()
  assert.equal(result.ok, true, `stale files: ${result.stale.join(', ')}`)
  assert.deepEqual(result.stale, [])
})

test('renderTsConstants and renderDartConstants reflect tampered values so --check cannot false-pass', () => {
  const raw = fs.readFileSync(constantsPath, 'utf8')
  const original = JSON.parse(raw)
  const mutated = structuredClone(original)
  mutated.audioValidation.defaultMinBytesPerSec = 9999

  assert.notEqual(renderTsConstants(mutated), renderTsConstants(original))
  assert.notEqual(renderDartConstants(mutated), renderDartConstants(original))
  assert.match(renderTsConstants(mutated), /defaultMinBytesPerSec:\s*9999/)
  assert.match(renderDartConstants(mutated), /defaultMinBytesPerSec\s*=\s*9999/)

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'any-listen-contracts-'))
  try {
    const tempConstantsDir = path.join(tempRoot, 'packages/shared/contracts')
    fs.mkdirSync(tempConstantsDir, { recursive: true })
    fs.writeFileSync(path.join(tempConstantsDir, 'constants.json'), raw, 'utf8')

    syncGeneratedConstants(tempRoot)
    assert.deepEqual(checkGeneratedConstants(tempRoot), { ok: true, stale: [] })

    const tempTsPath = path.join(tempRoot, tsGeneratedRel)
    fs.writeFileSync(tempTsPath, fs.readFileSync(tempTsPath, 'utf8').replace('6500', '9999'), 'utf8')
    const tsStale = checkGeneratedConstants(tempRoot)
    assert.equal(tsStale.ok, false)
    assert.deepEqual(tsStale.stale, [tsGeneratedRel])

    const tempDartPath = path.join(tempRoot, dartGeneratedRel)
    fs.writeFileSync(tempDartPath, fs.readFileSync(tempDartPath, 'utf8').replace('6500', '9999'), 'utf8')
    const bothStale = checkGeneratedConstants(tempRoot)
    assert.equal(bothStale.ok, false)
    assert.deepEqual(bothStale.stale, [tsGeneratedRel, dartGeneratedRel])
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

// ---------- Domain 1: audio-validation.json ----------

interface AudioValidationFixture {
  schemaVersion: number
  domain: string
  detectMediaType: {
    cases: Array<{ name: string; description: string; base64: string; expected: string | null }>
  }
  parseIntervalSeconds: {
    cases: Array<{ name: string; input: string | null; expected: number }>
  }
  minExpectedAudioBytes: {
    cases: Array<{ name: string; interval: string | null; platform: string | null; expected: number }>
  }
  isAllowedMime: {
    cases: Array<{ name: string; input: string | null; expected: boolean }>
  }
  detectTailMoovRange: {
    cases: Array<{
      name: string
      description: string
      base64: string
      totalBytes: number
      maxTailBytes: number | null
      expected: [number, number] | null
    }>
  }
}

test('domain 1: audio-validation golden fixture', () => {
  const fixture = loadFixture<AudioValidationFixture>('audio-validation.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'audio-validation')

  for (const c of fixture.detectMediaType.cases) {
    assert.equal(detectAudioType(decodeBase64(c.base64)) ?? null, c.expected, `detectMediaType: ${c.name}`)
  }

  for (const c of fixture.parseIntervalSeconds.cases) {
    assert.equal(parseIntervalSeconds(c.input), c.expected, `parseIntervalSeconds: ${c.name}`)
  }

  for (const c of fixture.minExpectedAudioBytes.cases) {
    assert.equal(
      minExpectedAudioBytes(c.interval, { platform: c.platform }),
      c.expected,
      `minExpectedAudioBytes: ${c.name}`
    )
  }

  for (const c of fixture.isAllowedMime.cases) {
    assert.equal(isAllowedMime(c.input), c.expected, `isAllowedMime: ${c.name}`)
  }

  for (const c of fixture.detectTailMoovRange.cases) {
    const actual =
      c.maxTailBytes === null
        ? detectTailMoovRange(decodeBase64(c.base64), c.totalBytes)
        : detectTailMoovRange(decodeBase64(c.base64), c.totalBytes, c.maxTailBytes)
    const normalized = actual === null ? null : [actual.start, actual.end]
    assert.deepEqual(normalized, c.expected, `detectTailMoovRange: ${c.name}`)
  }
})

// ---------- Domain 2: source-scoring.json ----------

interface SourceScoringFixture {
  schemaVersion: number
  domain: string
  backoffCooldown: {
    cases: Array<{
      name: string
      consecutiveFailures: number
      baseCooldownMs: number | null
      maxCooldownMs: number | null
      expectedMs: number
    }>
  }
  scoreStats: {
    tolerance: number
    cases: Array<{ name: string; nowMs: number; stats: SourceStats | null; expectedScore: number }>
  }
  candidateSelection: {
    cases: Array<{
      name: string
      nowMs: number
      platform: string
      quality: string
      limit: number
      urgent: boolean
      allowCooldownEscape: boolean
      candidates: Array<{ id: string; stats: SourceStats }>
      expectedIds: string[]
    }>
  }
}

test('domain 2: source-scoring golden fixture', () => {
  const fixture = loadFixture<SourceScoringFixture>('source-scoring.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'source-scoring')

  for (const c of fixture.backoffCooldown.cases) {
    const actual =
      c.baseCooldownMs !== null && c.maxCooldownMs !== null
        ? computeBackoffCooldownMs(c.consecutiveFailures, c.baseCooldownMs, c.maxCooldownMs)
        : computeBackoffCooldownMs(c.consecutiveFailures)
    assert.equal(actual, c.expectedMs, `backoffCooldown: ${c.name}`)
  }

  for (const c of fixture.scoreStats.cases) {
    const stats = c.stats === null ? undefined : { ...emptySourceStats(), ...c.stats }
    const actual = scoreSource(stats, c.nowMs)
    assert.ok(
      Math.abs(actual - c.expectedScore) <= fixture.scoreStats.tolerance,
      `scoreStats: ${c.name} expected=${c.expectedScore} actual=${actual} tolerance=${fixture.scoreStats.tolerance}`
    )
  }

  for (const c of fixture.candidateSelection.cases) {
    const candidates: SourceCandidate[] = c.candidates.map((entry) => ({
      id: entry.id,
      extensionId: 'golden',
      sourceId: entry.id,
      platform: c.platform,
      quality: c.quality,
    }))
    const statsById = new Map<string, SourceStats>(
      c.candidates.map((entry) => [entry.id, { ...emptySourceStats(), ...entry.stats }])
    )
    const selected = selectSourceCandidates(candidates, statsById, c.nowMs, c.limit, () => 0.5, {
      mode: c.urgent ? 'urgent' : 'background',
      allowCooldownEscape: c.allowCooldownEscape,
    })
    assert.deepEqual(
      selected.map((s) => s.id),
      c.expectedIds,
      `candidateSelection: ${c.name}`
    )
  }
})

// ---------- Domain 3: comment-aggregation.json ----------

interface CommentAggregationFixture {
  schemaVersion: number
  domain: string
  mergeCases: Array<{
    name: string
    primarySource: string
    perPlatformLimit: number
    maxTotal: number
    batches: Array<{
      source: string
      list: Array<{ id: string; text: string; likedCount: number; time: number }>
    }>
    expected: Array<{ id: string; text: string; likedCount: number }>
  }>
}

test('domain 3: comment-aggregation golden fixture', () => {
  const fixture = loadFixture<CommentAggregationFixture>('comment-aggregation.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'comment-aggregation')

  for (const c of fixture.mergeCases) {
    const batches = c.batches.map((b) => ({
      source: b.source,
      list: b.list.map((item) => ({
        id: item.id,
        text: item.text,
        likedCount: item.likedCount,
        time: item.time,
        userName: 'tester',
      })) as Koda.Resource.MusicCommentItem[],
    }))
    const merged = mergePlatformHotComments(batches, {
      primarySource: c.primarySource,
      perPlatformLimit: c.perPlatformLimit,
      maxTotal: c.maxTotal,
    })
    const actual = merged.map((item) => ({
      id: item.id,
      text: item.text,
      likedCount: item.likedCount,
    }))
    assert.deepEqual(actual, c.expected, `mergeCases: ${c.name}`)
  }
})

// ---------- Domain 4: roam-normalize.json ----------

interface RoamNormalizeFixture {
  schemaVersion: number
  domain: string
  normalizeText: { cases: Array<{ name: string; input: string | null; expected: string }> }
  normalizeTitle: { cases: Array<{ name: string; input: string | null; expected: string }> }
  splitArtists: { cases: Array<{ name: string; input: string | null; expected: string[] }> }
  primaryArtist: { cases: Array<{ name: string; input: string | null; expected: string }> }
  trackFingerprint: {
    cases: Array<{ name: string; trackName: string | null; singer: string | null; expected: string }>
  }
  isNoiseTrack: {
    cases: Array<{ name: string; input: string | null; seedNames: string[]; expected: boolean }>
  }
  decayWeight: {
    tolerance: number
    cases: Array<{
      name: string
      tsMs: number
      nowMs: number
      halfLifeDays: number | null
      expectedWeight: number
    }>
  }
  routeQuotas: {
    expected: Record<string, Record<string, number>>
  }
}

test('domain 4: roam-normalize golden fixture', () => {
  const fixture = loadFixture<RoamNormalizeFixture>('roam-normalize.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'roam-normalize')

  for (const c of fixture.normalizeText.cases) {
    assert.equal(normalizeText(c.input), c.expected, `normalizeText: ${c.name}`)
  }

  for (const c of fixture.normalizeTitle.cases) {
    assert.equal(normalizeTitle(c.input), c.expected, `normalizeTitle: ${c.name}`)
  }

  for (const c of fixture.splitArtists.cases) {
    assert.deepEqual(splitArtists(c.input), c.expected, `splitArtists: ${c.name}`)
  }

  for (const c of fixture.primaryArtist.cases) {
    assert.equal(primaryArtist(c.input), c.expected, `primaryArtist: ${c.name}`)
  }

  for (const c of fixture.trackFingerprint.cases) {
    assert.equal(trackFingerprint(c.trackName, c.singer), c.expected, `trackFingerprint: ${c.name}`)
  }

  for (const c of fixture.isNoiseTrack.cases) {
    assert.equal(isNoiseTrack(c.input, c.seedNames), c.expected, `isNoiseTrack: ${c.name}`)
  }

  for (const c of fixture.decayWeight.cases) {
    const actual =
      c.halfLifeDays === null
        ? decayWeight(c.tsMs, c.nowMs)
        : decayWeight(c.tsMs, c.nowMs, c.halfLifeDays)
    assert.ok(
      Math.abs(actual - c.expectedWeight) <= fixture.decayWeight.tolerance,
      `decayWeight: ${c.name} expected=${c.expectedWeight} actual=${actual} tolerance=${fixture.decayWeight.tolerance}`
    )
  }

  assert.deepEqual(ROUTE_QUOTAS, fixture.routeQuotas.expected, 'routeQuotas')
})

// ---------- Domain 5: download-quality.json ----------

interface DownloadQualityFixture {
  schemaVersion: number
  domain: string
  fallbackChain: {
    cases: Array<{ name: string; requested: string; expected: string[] }>
  }
  trackKey: {
    cases: Array<{ name: string; source: string; musicId: string; id: string; expected: string }>
  }
}

test('domain 5: download-quality golden fixture', () => {
  const fixture = loadFixture<DownloadQualityFixture>('download-quality.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'download-quality')

  for (const c of fixture.fallbackChain.cases) {
    assert.deepEqual(
      qualityFallbackChain(c.requested as Koda.DownloadV2.DownloadQuality),
      c.expected,
      `fallbackChain: ${c.name}`
    )
  }

  for (const c of fixture.trackKey.cases) {
    const track = {
      id: c.id,
      meta: { source: c.source, musicId: c.musicId },
    } as Koda.Music.MusicInfo
    assert.equal(buildDownloadTrackKey(track), c.expected, `buildDownloadTrackKey: ${c.name}`)
    assert.equal(buildTrackKey(track), c.expected, `view-main buildTrackKey: ${c.name}`)
  }
})

// ---------- Domain 6: track-id.json ----------

interface TrackIdFixture {
  schemaVersion: number
  domain: string
  fromMusicInfo: {
    cases: Array<{
      name: string
      source: string
      id: string
      musicId: string
      songMid?: string
      songId?: string
      hash?: string
      expected: string
    }>
  }
  canonicalize: {
    cases: Array<{
      name: string
      rawId: string
      platformHint: string | null
      expected: string
    }>
  }
  parse: {
    cases: Array<{
      name: string
      input: string
      valid: boolean
      platform?: string
      nativeId?: string
      audioId?: string
      fileHash?: string
    }>
  }
}

test('domain 6: track-id golden fixture', () => {
  const fixture = loadFixture<TrackIdFixture>('track-id.json')
  assert.equal(fixture.schemaVersion, 1)
  assert.equal(fixture.domain, 'track-id')

  for (const c of fixture.fromMusicInfo.cases) {
    const track = {
      id: c.id,
      meta: {
        source: c.source,
        musicId: c.musicId,
        ...(c.songMid !== undefined ? { songMid: c.songMid } : {}),
        ...(c.songId !== undefined ? { songId: c.songId } : {}),
        ...(c.hash !== undefined ? { hash: c.hash } : {}),
      },
    } as Koda.Music.MusicInfo
    const actual = buildTrackIdFromMusicInfo(track)
    assert.equal(actual, c.expected, `fromMusicInfo: ${c.name}`)
    assert.equal(isCanonicalTrackId(actual), true, `fromMusicInfo canonical check: ${c.name}`)
    assert.equal(canonicalizeTrackId(actual, c.source), actual, `fromMusicInfo idempotent: ${c.name}`)
  }

  for (const c of fixture.canonicalize.cases) {
    const actual = canonicalizeTrackId(c.rawId, c.platformHint)
    assert.equal(actual, c.expected, `canonicalize: ${c.name}`)
    assert.equal(isCanonicalTrackId(actual), true, `canonicalize valid: ${c.name}`)
    assert.equal(canonicalizeTrackId(actual), actual, `canonicalize idempotent: ${c.name}`)
  }

  for (const c of fixture.parse.cases) {
    const parsed = parseTrackId(c.input)
    assert.equal(isCanonicalTrackId(c.input), c.valid, `isCanonicalTrackId: ${c.name}`)
    if (!c.valid) {
      assert.equal(parsed, null, `parseTrackId invalid: ${c.name}`)
      continue
    }
    assert.ok(parsed !== null, `parseTrackId valid: ${c.name}`)
    assert.equal(parsed.platform, c.platform, `parseTrackId platform: ${c.name}`)
    assert.equal(parsed.nativeId, c.nativeId, `parseTrackId nativeId: ${c.name}`)
    assert.equal(parsed.audioId, c.audioId, `parseTrackId audioId: ${c.name}`)
    assert.equal(parsed.fileHash, c.fileHash, `parseTrackId fileHash: ${c.name}`)
  }
})
