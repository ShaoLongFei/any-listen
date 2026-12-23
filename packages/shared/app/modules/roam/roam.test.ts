import assert from 'node:assert/strict'
import test from 'node:test'

import { RoamEngine } from './engine'
import { RoamGraphCache } from './graphCache'
import { isNoiseTrack, matchesDislikeRule, normalizeTitle, primaryArtist, trackFingerprint } from './normalize'
import { rankCooccurringTrackIds, selectRoamBatch, type ScoredCandidate, type SessionAffinityState } from './scorer'
import { emptyRoamProfile, type RoamProfileData, type RoamSeedSnapshot } from './types'
import type { WyGraphFetcher } from './wyGraphClient'

const makeTrack = (id: string, name: string, singer: string, source = 'wy'): AnyListen.Music.MusicInfoOnline => ({
  id: `${source}_${id}`,
  name,
  singer,
  interval: '04:00',
  isLocal: false,
  meta: {
    source,
    musicId: id,
    albumName: 'Test Album',
    picUrl: null,
    qualitys: { '128k': { sizeStr: '3.5MB' } },
    createTime: 0,
    posTime: 0,
    updateTime: 0,
  },
})

test('normalizeTitle, primaryArtist, and trackFingerprint align cross-platform track variants', () => {
  assert.equal(normalizeTitle('晴天 (Live)'), '晴天')
  assert.equal(normalizeTitle('富士山下（电影主题曲）'), '富士山下')
  assert.equal(primaryArtist('周杰伦、费玉清'), '周杰伦')
  assert.equal(trackFingerprint('晴天 (Live)', '周杰伦'), trackFingerprint('晴天', '周杰伦'))
})

test('isNoiseTrack filters karaoke/DJ/sped-up/cover tracks unless seed itself matches', () => {
  assert.equal(isNoiseTrack('晴天 (伴奏)'), true)
  assert.equal(isNoiseTrack('富士山下 (DJ版)'), true)
  assert.equal(isNoiseTrack('夜曲 0.8x 变速版'), true)
  assert.equal(isNoiseTrack('稻香 (翻唱)'), true)
  assert.equal(isNoiseTrack('晴天'), false)
  // Seed exemption
  assert.equal(isNoiseTrack('富士山下 (DJ版)', ['热播 (DJ版)']), false)
})

test('matchesDislikeRule enforces song-only, artist-only, and song+artist rules', () => {
  const rules = [
    { name: '起风了', singer: '买辣椒也用券' },
    { name: null, singer: '某屏蔽歌手' },
    { name: '孤勇者', singer: null },
  ]
  assert.equal(matchesDislikeRule('起风了 (Live)', '买辣椒也用券', rules), true)
  assert.equal(matchesDislikeRule('起风了', '其他歌手', rules), false)
  assert.equal(matchesDislikeRule('任意歌曲', '某屏蔽歌手、合作歌手', rules), true)
  assert.equal(matchesDislikeRule('孤勇者', '陈奕迅', rules), true)
  assert.equal(matchesDislikeRule('富士山下', '陈奕迅', rules), false)
})

test('rankCooccurringTrackIds promotes tracks appearing across multiple independent playlists', () => {
  const ranked = rankCooccurringTrackIds(
    [
      { id: 'pl1', trackIds: ['100', '200', '300', '999'], tags: ['粤语'] },
      { id: 'pl2', trackIds: ['200', '400', '500', '999'], tags: ['粤语', '怀旧'] },
      { id: 'pl3', trackIds: ['200', '600'], tags: ['感动'] },
    ],
    new Set(['999']),
    10
  )
  assert.equal(ranked[0].wySongId, '200')
  assert.equal(ranked[0].cooccurCount, 3)
  assert.ok(!ranked.some((r) => r.wySongId === '999'), 'seed track should be excluded')
})

test('selectRoamBatch enforces sliding-window artist dispersal, dislike exclusion, and noise filtering', () => {
  const session: SessionAffinityState = {
    artistBoosts: new Map(),
    tagBoosts: new Map(),
    playlistPenalties: new Map(),
    sessionPlayedFingerprints: new Set(),
    recentArtists: [],
    recentPlaylists: [],
    excludedClusterArtists: new Set(),
  }

  const candidates: ScoredCandidate[] = [
    {
      musicInfo: makeTrack('1', '歌A1', '歌手甲'),
      fingerprint: trackFingerprint('歌A1', '歌手甲'),
      artist: '歌手甲',
      baseScore: 10,
      reason: { route: 'cooccur', label: '共现', sourcePlaylistId: 'p1' },
    },
    {
      musicInfo: makeTrack('2', '歌A2', '歌手甲'),
      fingerprint: trackFingerprint('歌A2', '歌手甲'),
      artist: '歌手甲',
      baseScore: 9.8,
      reason: { route: 'cooccur', label: '共现', sourcePlaylistId: 'p2' },
    },
    {
      musicInfo: makeTrack('3', '歌B1 (伴奏)', '歌手乙'),
      fingerprint: trackFingerprint('歌B1 (伴奏)', '歌手乙'),
      artist: '歌手乙',
      baseScore: 9.9,
      reason: { route: 'cooccur', label: '共现', sourcePlaylistId: 'p3' },
    },
    {
      musicInfo: makeTrack('4', '歌C1', '歌手丙'),
      fingerprint: trackFingerprint('歌C1', '歌手丙'),
      artist: '歌手丙',
      baseScore: 8.5,
      reason: { route: 'cooccur', label: '共现', sourcePlaylistId: 'p4' },
    },
    {
      musicInfo: makeTrack('5', '歌D1', '歌手丁'),
      fingerprint: trackFingerprint('歌D1', '歌手丁'),
      artist: '歌手丁',
      baseScore: 8.0,
      reason: { route: 'tag_explore', label: '探索', sourcePlaylistId: 'p5' },
    },
    {
      musicInfo: makeTrack('6', '歌E1', '歌手戊'),
      fingerprint: trackFingerprint('歌E1', '歌手戊'),
      artist: '歌手戊',
      baseScore: 7.5,
      reason: { route: 'simi_song', label: '相似', sourcePlaylistId: 'p6' },
    },
    {
      musicInfo: makeTrack('7', '被屏蔽歌', '歌手己'),
      fingerprint: trackFingerprint('被屏蔽歌', '歌手己'),
      artist: '歌手己',
      baseScore: 12,
      reason: { route: 'cooccur', label: '共现', sourcePlaylistId: 'p7' },
    },
  ]

  const picked = selectRoamBatch({
    mode: 'default',
    candidates,
    batchSize: 4,
    dislikeRules: [{ name: '被屏蔽歌', singer: '歌手己' }],
    libraryFingerprints: new Set(),
    recentPlayedMap: new Map(),
    profile: emptyRoamProfile(),
    session,
    seedNames: ['晴天'],
    rng: () => 0.5,
  })

  assert.equal(picked.length, 4)
  assert.ok(!picked.some((t) => t.musicInfo.name.includes('伴奏')))
  assert.ok(!picked.some((t) => t.musicInfo.name === '被屏蔽歌'))
  // 歌手甲 must not appear twice inside a 4-track window when other artists are available
  const artistCounts = picked.filter((t) => t.musicInfo.singer === '歌手甲').length
  assert.equal(artistCounts, 1)
})

test('RoamEngine runs end-to-end co-occurrence recall, pivots on 2 early skips, and degrades cleanly on network failure', async () => {
  let savedProfile: RoamProfileData = emptyRoamProfile()
  const snapshot: RoamSeedSnapshot = {
    loveTracks: [makeTrack('65766', '富士山下', '陈奕迅')],
    libraryTracks: [makeTrack('186016', '晴天', '周杰伦')],
    playCounts: [],
    dislikeRules: [],
    get profile() {
      return savedProfile
    },
  }

  const fakeFetcher: WyGraphFetcher = {
    async postWeapi(path) {
      if (path === '/weapi/discovery/simiPlaylist') {
        return {
          code: 200,
          playlists: [
            { id: 1001, name: '粤语精选1', trackCount: 50 },
            { id: 1002, name: '粤语精选2', trackCount: 60 },
          ],
        }
      }
      if (path === '/weapi/v3/playlist/detail') {
        return {
          code: 200,
          playlist: {
            name: '粤语精选',
            tags: ['粤语', '怀旧'],
            trackIds: [{ id: 201 }, { id: 202 }, { id: 203 }, { id: 204 }],
          },
        }
      }
      if (path === '/weapi/v3/song/detail') {
        return {
          code: 200,
          songs: [
            { id: 201, name: '葡萄成熟时', ar: [{ id: 2116, name: '陈奕迅' }], al: { id: 1, name: 'U87' }, dt: 277000 },
            { id: 202, name: '钟无艳', ar: [{ id: 7001, name: '谢安琪' }], al: { id: 2, name: '3/8' }, dt: 268000 },
            { id: 203, name: '少女的祈祷', ar: [{ id: 7002, name: '杨千嬅' }], al: { id: 3, name: 'Play It Loud' }, dt: 210000 },
            { id: 204, name: '好心分手', ar: [{ id: 7003, name: '卢巧音' }], al: { id: 4, name: '赏味人间' }, dt: 185000 },
          ],
          privileges: [
            { id: 201, maxbr: 999000 },
            { id: 202, maxbr: 320000 },
            { id: 203, maxbr: 320000 },
            { id: 204, maxbr: 320000 },
          ],
        }
      }
      if (path === '/weapi/v1/discovery/simiSong') {
        return {
          code: 200,
          songs: [{ id: 205, name: '灰姑娘', artists: [{ id: 7004, name: '梁咏琪' }], album: { name: '花火' }, duration: 220000 }],
        }
      }
      return null
    },
    async searchWySong() {
      return []
    },
    async fetchTagPlaylists() {
      return [{ id: 't1', name: '粤语金曲', source: 'wy' }]
    },
    async fetchPlaylistTracks() {
      return [makeTrack('301', '海阔天空', 'Beyond'), makeTrack('302', '光辉岁月', 'Beyond')]
    },
  }

  const engine = new RoamEngine({
    cache: new RoamGraphCache(),
    dataPort: {
      getSeedSnapshot: async () => snapshot,
      saveProfile: async (p) => {
        savedProfile = p
      },
    },
    fetcher: fakeFetcher,
  })

  const res = await engine.start({ mode: 'default' })
  assert.ok(res.sessionId)
  assert.ok(res.tracks.length >= 4)
  assert.ok(res.tracks.some((t) => t.reason.route === 'cooccur'))

  // Consecutive early skips trigger pivot refresh
  const fb1 = await engine.feedback({
    sessionId: res.sessionId,
    musicInfo: res.tracks[0].musicInfo,
    event: 'skip_early',
    listenedSeconds: 5,
    durationSeconds: 240,
  })
  assert.equal(fb1.shouldRefreshUpcoming, false)
  const fb2 = await engine.feedback({
    sessionId: res.sessionId,
    musicInfo: res.tracks[1].musicInfo,
    event: 'skip_early',
    listenedSeconds: 6,
    durationSeconds: 240,
  })
  assert.equal(fb2.shouldRefreshUpcoming, true)
  assert.equal(savedProfile.events.length, 2)

  // Degraded mode: all weapi calls fail, still serves familiar + tag tracks without crashing
  const brokenEngine = new RoamEngine({
    cache: new RoamGraphCache(),
    dataPort: {
      getSeedSnapshot: async () => snapshot,
      saveProfile: async () => {},
    },
    fetcher: {
      async postWeapi() {
        return null
      },
      async searchWySong() {
        return []
      },
      async fetchTagPlaylists() {
        return [{ id: 't1', name: 'Fallback', source: 'tx' }]
      },
      async fetchPlaylistTracks() {
        return [makeTrack('901', '兜底曲目', '兜底歌手', 'tx')]
      },
    },
  })
  const fallbackRes = await brokenEngine.start({ mode: 'default' })
  assert.equal(fallbackRes.degraded, true)
  assert.ok(fallbackRes.tracks.length >= 1)
})
