import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  createFileTrackSourcePreferenceStore,
  listTrackSourceCandidates,
  normalizeTrackFingerprint,
  TrackSourcePreferenceStore,
} from './candidateSources'
import { SourceDiagnostics } from './sourceDiagnostics'
import { recordSourceAttempt } from './sourceScore'
import { SourceScoreStore } from './sourceScoreStore'

const makeTrack = (
  platform: string,
  musicId: string,
  overrides: Partial<AnyListen.Music.MusicInfoOnline> = {}
): AnyListen.Music.MusicInfoOnline => ({
  id: `${platform}_${musicId}`,
  name: '晴天',
  singer: '周杰伦',
  interval: '04:29',
  ...overrides,
  meta: {
    source: platform,
    musicId,
    albumName: '叶惠美',
    picUrl: null,
    qualitys: {
      '128k': { sizeStr: '4.1MB' },
      '320k': { sizeStr: '10.2MB' },
    },
    createTime: 0,
    updateTime: 0,
    posTime: 0,
    ...(overrides.meta ?? {}),
  },
})

test('normalizeTrackFingerprint normalizes punctuation, whitespace, case, and multi-artist order while preserving version markers', () => {
  const fpA = normalizeTrackFingerprint({ name: '珊瑚海', singer: '周杰伦 / 梁心颐' })
  const fpB = normalizeTrackFingerprint({ name: ' 珊瑚海 ', singer: '梁心颐、周杰伦' })
  assert.equal(fpA, fpB)

  const studio = normalizeTrackFingerprint({ name: '晴天', singer: '周杰伦' })
  const live = normalizeTrackFingerprint({ name: '晴天 (Live)', singer: '周杰伦' })
  const remix = normalizeTrackFingerprint({ name: '晴天 (DJ Remix)', singer: '周杰伦' })
  assert.notEqual(studio, live)
  assert.notEqual(studio, remix)
  assert.notEqual(live, remix)

  const latin1 = normalizeTrackFingerprint({ name: "Don't Stop Me Now", singer: 'Queen' })
  const latin2 = normalizeTrackFingerprint({ name: 'dont stop me now', singer: 'queen' })
  assert.equal(latin1, latin2)
})

test('TrackSourcePreferenceStore persists preferences atomically to disk and supports round-trip save/get/clear', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'any-listen-src-pref-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const filePath = join(dir, 'track-source-preferences.json')
  const store1 = await createFileTrackSourcePreferenceStore(filePath)
  const orig = makeTrack('wy', '186016')
  const chosen = makeTrack('tx', '0039MnYb0qxYhV', {
    meta: {
      source: 'tx',
      musicId: '0039MnYb0qxYhV',
      albumName: '叶惠美',
      picUrl: null,
      qualitys: { '128k': { sizeStr: '4MB' }, '320k': { sizeStr: '10MB' }, flac: { sizeStr: '30MB' } },
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  })

  const saved = store1.savePreference({ track: orig, candidate: chosen }, 1_700_000_000_000)
  await store1.flush()
  assert.equal(saved.platform, 'tx')
  assert.equal(saved.musicId, '0039MnYb0qxYhV')
  assert.equal(saved.fingerprint, normalizeTrackFingerprint(orig))

  // Reopen from disk to verify crash-safe persistence
  const store2 = await createFileTrackSourcePreferenceStore(filePath)
  const reloaded = store2.get({ name: '晴天', singer: '周杰伦' })
  assert.ok(reloaded)
  assert.equal(reloaded.platform, 'tx')
  assert.equal(reloaded.musicId, '0039MnYb0qxYhV')
  assert.equal(reloaded.musicInfo?.meta.source, 'tx')
  assert.equal(reloaded.updatedAt, 1_700_000_000_000)

  // Clear and verify deletion persists
  assert.equal(store2.clear(orig), true)
  assert.equal(store2.clear(orig), false)
  await store2.flush()

  const store3 = await createFileTrackSourcePreferenceStore(filePath)
  assert.equal(store3.get(orig), null)
})

test('listTrackSourceCandidates discovers cross-platform versions and classifies cached, ready, preview_blocked, unavailable accurately', async () => {
  const now = 1_700_000_100_000
  const currentWy = makeTrack('wy', 'wy-1', {
    meta: {
      source: 'wy',
      musicId: 'wy-1',
      albumName: '叶惠美',
      picUrl: null,
      qualitys: { '128k': { sizeStr: '4MB' }, '320k': { sizeStr: '10MB' } },
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  })
  const altTx = makeTrack('tx', 'tx-1', {
    meta: {
      source: 'tx',
      musicId: 'tx-1',
      albumName: '叶惠美',
      picUrl: null,
      qualitys: { '128k': { sizeStr: '4MB' }, '320k': { sizeStr: '10MB' }, flac: { sizeStr: '32MB' } },
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  })
  const altKg = makeTrack('kg', 'kg-1', {
    meta: {
      source: 'kg',
      musicId: 'kg-1',
      albumName: '叶惠美',
      picUrl: null,
      qualitys: { '128k': { sizeStr: '4MB' }, '320k': { sizeStr: '10MB' }, flac24bit: { sizeStr: '64MB' } },
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  })
  const altKw = makeTrack('kw', 'kw-1')
  const altMg = makeTrack('mg', 'mg-1')

  const scoreStore = new SourceScoreStore()
  // tx is fast & healthy
  scoreStore.update(
    { extensionId: 'ext-src', sourceId: 'fish', platform: 'tx', quality: 'flac' },
    (prev) => recordSourceAttempt(recordSourceAttempt(prev, 'success', now - 1000, 85), 'success', now - 500, 95)
  )
  // wy is healthy with ~220ms latency
  scoreStore.update(
    { extensionId: 'ext-src', sourceId: 'fish', platform: 'wy', quality: '320k' },
    (prev) => recordSourceAttempt(prev, 'success', now - 1000, 220)
  )
  // kw has recent preview block
  const diag = new SourceDiagnostics()
  diag.record({
    traceId: 'trace-preview',
    at: now - 5_000,
    extensionId: 'ext-src',
    sourceId: 'ext-src__kw:fish',
    stage: 'error',
    ok: false,
    previewIntercepted: true,
  })

  const prefStore = new TrackSourcePreferenceStore()
  prefStore.savePreference({ track: currentWy, candidate: altTx }, now - 10_000)

  const altMap: Record<string, AnyListen.Music.MusicInfoOnline> = {
    tx: altTx,
    kg: altKg,
    kw: altKw,
    mg: altMg,
  }

  const result = await listTrackSourceCandidates(currentWy, {
    now: () => now,
    getEnabledMusicUrlCandidates: async () => [
      { scriptId: 'ext-src__wy:fish', sourceScriptId: 'fish', extensionId: 'ext-src', sourceId: 'wy', qualities: ['128k', '320k'] },
      { scriptId: 'ext-src__tx:fish', sourceScriptId: 'fish', extensionId: 'ext-src', sourceId: 'tx', qualities: ['128k', '320k', 'flac'] },
      { scriptId: 'ext-src__kg:fish', sourceScriptId: 'fish', extensionId: 'ext-src', sourceId: 'kg', qualities: ['128k', '320k', 'flac24bit'] },
      { scriptId: 'ext-src__kw:fish', sourceScriptId: 'fish', extensionId: 'ext-src', sourceId: 'kw', qualities: ['128k', '320k'] },
      // Notice: mg has NO enabled musicUrl candidate -> unavailable
    ],
    getSearchSources: () => [
      { id: 'wy', name: '网易云', extensionId: 'ext-cat' },
      { id: 'tx', name: 'QQ音乐', extensionId: 'ext-cat' },
      { id: 'kg', name: '酷狗', extensionId: 'ext-cat' },
      { id: 'kw', name: '酷我', extensionId: 'ext-cat' },
      { id: 'mg', name: '咪咕', extensionId: 'ext-cat' },
    ],
    searchTrackOnSource: async ({ source }) => altMap[source] ?? null,
    getSourceScoreStore: async () => scoreStore,
    getDiagnosticsSnapshot: () => diag.snapshot(),
    getPreferenceStore: async () => prefStore,
    isTrackCached: async (track) => track.meta.source === 'kg',
  })

  assert.equal(result.fingerprint, normalizeTrackFingerprint(currentWy))
  assert.equal(result.preference?.platform, 'tx')
  assert.equal(result.candidates.length, 5)

  // Order: current (wy) -> preferred (tx) -> cached (kg) -> preview_blocked (kw) -> unavailable (mg)
  assert.deepEqual(
    result.candidates.map((c) => c.platform),
    ['wy', 'tx', 'kg', 'kw', 'mg']
  )

  const byPlatform = new Map(result.candidates.map((c) => [c.platform, c]))
  assert.equal(byPlatform.get('wy')?.isCurrent, true)
  assert.equal(byPlatform.get('wy')?.status, 'ready')
  assert.equal(byPlatform.get('wy')?.latencyMs, 220)
  assert.equal(byPlatform.get('wy')?.bestQuality, '320k')
  assert.equal(byPlatform.get('wy')?.durationSec, 269)

  assert.equal(byPlatform.get('tx')?.isPreferred, true)
  assert.equal(byPlatform.get('tx')?.status, 'ready')
  assert.equal(byPlatform.get('tx')?.bestQuality, 'flac')
  assert.equal(byPlatform.get('tx')?.latencyMs, 90)
  assert.ok((byPlatform.get('tx')?.healthScore ?? 0) > (byPlatform.get('wy')?.healthScore ?? 0))
  assert.ok((byPlatform.get('tx')?.healthScore ?? 0) > 0.35)

  assert.equal(byPlatform.get('kg')?.status, 'cached')
  assert.equal(byPlatform.get('kg')?.bestQuality, 'flac24bit')

  assert.equal(byPlatform.get('kw')?.status, 'preview_blocked')

  assert.equal(byPlatform.get('mg')?.status, 'unavailable')
  assert.equal(byPlatform.get('mg')?.healthScore, 0)
})

test('listTrackSourceCandidates retains remembered offline preference even when live search returns empty', async () => {
  const currentWy = makeTrack('wy', 'wy-2')
  const savedKg = makeTrack('kg', 'kg-saved')
  const prefStore = new TrackSourcePreferenceStore()
  prefStore.savePreference({ track: currentWy, candidate: savedKg }, 1_700_000_000_000)

  const result = await listTrackSourceCandidates(currentWy, {
    getEnabledMusicUrlCandidates: async () => [
      { scriptId: 'ext__wy:s1', sourceScriptId: 's1', extensionId: 'ext', sourceId: 'wy', qualities: ['128k'] },
      { scriptId: 'ext__kg:s1', sourceScriptId: 's1', extensionId: 'ext', sourceId: 'kg', qualities: ['320k'] },
    ],
    getSearchSources: () => [{ id: 'kg', name: '酷狗', extensionId: 'ext-cat' }],
    searchTrackOnSource: async () => null,
    getSourceScoreStore: async () => new SourceScoreStore(),
    getDiagnosticsSnapshot: () => new SourceDiagnostics().snapshot(),
    getPreferenceStore: async () => prefStore,
    isTrackCached: async (track) => track.meta.source === 'kg',
  })

  assert.equal(result.candidates.length, 2)
  assert.equal(result.candidates[0].platform, 'wy')
  assert.equal(result.candidates[1].platform, 'kg')
  assert.equal(result.candidates[1].isPreferred, true)
  assert.equal(result.candidates[1].status, 'cached')
})
