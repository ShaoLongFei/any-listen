import assert from 'node:assert/strict'
import test from 'node:test'

import { CONTRACT_CONSTANTS } from '@koda/common/generatedConstants'

import {
  applyFlatSettingsPatch,
  computeInsertPosition,
  createDefaultSettings,
  flatToLayeredSettings,
  formatMsToInterval,
  generateRebalancedPositions,
  isWebWritableSettingsSection,
  layeredToFlatSettings,
  loadLayeredSettingsFromKv,
  musicInfoToTrack,
  needsPositionRebalance,
  parseIntervalToMs,
  parseProxyPort,
  settingsToKvSections,
  SPARSE_POSITION_STEP,
  trackToMusicInfo,
  WEB_WRITABLE_SETTINGS_SECTIONS,
  type Playlist,
  type QueueItem,
  type QueueOrigin,
  type Track,
} from './index'

test('parseIntervalToMs and formatMsToInterval round-trip mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(parseIntervalToMs('03:55'), 235_000)
  assert.equal(parseIntervalToMs('01:02:03'), 3_723_000)
  assert.equal(parseIntervalToMs('invalid'), null)
  assert.equal(parseIntervalToMs(null), null)

  assert.equal(formatMsToInterval(235_000), '03:55')
  assert.equal(formatMsToInterval(3_723_000), '01:02:03')
  assert.equal(formatMsToInterval(0), null)
  assert.equal(formatMsToInterval(null), null)
})

test('musicInfoToTrack and trackToMusicInfo round-trip losslessly across all 5 platforms', () => {
  const samples: Koda.Music.MusicInfo[] = [
    {
      id: 'wy_186016',
      name: '晴天',
      singer: '周杰伦',
      interval: '04:29',
      meta: {
        source: 'wy',
        musicId: '186016',
        albumName: '叶惠美',
        albumId: '18886',
        wyArtistId: '6452',
        year: 2003,
        trackNo: 3,
        discNo: 1,
        picUrl: 'https://p1.music.126.net/cover.jpg?param=500y500',
        qualitys: {
          flac24bit: { sizeStr: '68.4MB' },
          flac: { sizeStr: '31.2MB' },
          '320k': { sizeStr: '10.3MB' },
          '128k': { sizeStr: '4.1MB' },
        },
        createTime: 0,
        updateTime: 0,
        posTime: 0,
      },
    },
    {
      id: 'tx_0039MnYb0qxYhV',
      name: '七里香',
      singer: '周杰伦',
      interval: '04:59',
      meta: {
        source: 'tx',
        musicId: '0039MnYb0qxYhV',
        songId: '97773',
        strMediaMid: '0039MnYb0qxYhV',
        albumMid: '000MkMni19ClKG',
        albumName: '七里香',
        picUrl: 'https://y.gtimg.cn/cover.jpg',
        qualitys: {
          flac: { sizeStr: '34MB' },
          '320k': { sizeStr: '11.4MB' },
        },
        createTime: 0,
        updateTime: 0,
        posTime: 0,
      },
    },
    {
      id: 'kg_12345_AABBCCDD11223344',
      name: '稻香',
      singer: '周杰伦',
      interval: '03:43',
      meta: {
        source: 'kg',
        musicId: '12345',
        hash: 'AABBCCDD11223344',
        albumId: '555666',
        albumAudioId: '777888',
        albumName: '魔杰座',
        picUrl: 'https://imge.kugou.com/cover.jpg',
        qualitys: {
          flac: { sizeStr: '27.5MB', hash: 'FLACHASH99887766' },
          '320k': { sizeStr: '8.5MB', hash: 'MP3HASH55443322' },
        },
        createTime: 0,
        updateTime: 0,
        posTime: 0,
      },
    },
    {
      id: 'kw_228908',
      name: '夜曲',
      singer: '周杰伦',
      interval: '03:46',
      meta: {
        source: 'kw',
        musicId: '228908',
        albumId: '991122',
        albumName: '十一月的萧邦',
        picUrl: null,
        qualitys: {
          '320k': { sizeStr: '8.6MB' },
        },
        createTime: 0,
        updateTime: 0,
        posTime: 0,
      },
    },
    {
      id: 'mg_60054701923',
      name: '告白气球',
      singer: '周杰伦',
      interval: '03:35',
      meta: {
        source: 'mg',
        musicId: '60054701923',
        copyrightId: '60054701923',
        albumId: '443322',
        lrcUrl: 'https://migu.example/lrc',
        mrcUrl: 'https://migu.example/mrc',
        trcUrl: 'https://migu.example/trc',
        albumName: '周杰伦的床边故事',
        picUrl: 'https://migu.example/cover.jpg',
        qualitys: {
          flac24bit: { sizeStr: '52MB' },
        },
        isPreview: true,
        createTime: 0,
        updateTime: 0,
        posTime: 0,
      },
    },
  ]

  for (const legacy of samples) {
    const track: Track = musicInfoToTrack(legacy)
    const backToLegacy = trackToMusicInfo(track)
    const roundTripped: Track = musicInfoToTrack(backToLegacy)

    assert.deepEqual(roundTripped, track, `round-trip mismatch for ${legacy.meta.source}`)
    assert.equal(backToLegacy.id, track.id)
    assert.equal(backToLegacy.name, legacy.name)
    assert.equal(backToLegacy.singer, legacy.singer)
    assert.equal(backToLegacy.interval, legacy.interval)
    assert.equal(backToLegacy.meta.source, legacy.meta.source)
    assert.equal(backToLegacy.meta.albumName, legacy.meta.albumName)
  }

  // Verify specific platform fields survived round-trip
  const wyLegacy = trackToMusicInfo(musicInfoToTrack(samples[0]))
  assert.equal(wyLegacy.id, 'wy:186016')
  assert.equal(wyLegacy.meta.wyArtistId, '6452')
  assert.equal(wyLegacy.meta.albumId, '18886')

  const txLegacy = trackToMusicInfo(musicInfoToTrack(samples[1]))
  assert.equal(txLegacy.id, 'tx:0039MnYb0qxYhV')
  assert.equal(txLegacy.meta.strMediaMid, '0039MnYb0qxYhV')
  assert.equal(txLegacy.meta.albumMid, '000MkMni19ClKG')
  assert.equal(txLegacy.meta.songId, '97773')

  const kgTrack = musicInfoToTrack(samples[2])
  assert.equal(kgTrack.id, 'kg:12345:AABBCCDD11223344')
  assert.equal(kgTrack.qualities.flac?.hash, 'FLACHASH99887766')
  const kgLegacy = trackToMusicInfo(kgTrack)
  assert.equal(kgLegacy.meta.hash, 'AABBCCDD11223344')
  assert.equal(kgLegacy.meta.albumAudioId, '777888')
  assert.equal(kgLegacy.meta.qualitys?.flac?.hash, 'FLACHASH99887766')

  const mgTrack = musicInfoToTrack(samples[4])
  assert.equal(mgTrack.isPreview, true)
  const mgLegacy = trackToMusicInfo(mgTrack)
  assert.equal(mgLegacy.meta.copyrightId, '60054701923')
  assert.equal(mgLegacy.meta.lrcUrl, 'https://migu.example/lrc')
  assert.equal(mgLegacy.meta.mrcUrl, 'https://migu.example/mrc')
  assert.equal(mgLegacy.meta.trcUrl, 'https://migu.example/trc')
  assert.equal(mgLegacy.meta.isPreview, true)
})

test('musicInfoToTrack handles kg hash-only fallback and preview alias flags', () => {
  const kgZeroAudioId: Koda.Music.MusicInfo = {
    id: 'kg_0_CAFEBABE12345678',
    name: 'Test Track',
    singer: 'AC/DC',
    interval: null,
    meta: {
      source: 'kg',
      musicId: '0',
      hash: 'CAFEBABE12345678',
      _interval: 215,
      albumName: '',
      pay: 'preview',
      createTime: 0,
      updateTime: 0,
      posTime: 0,
    },
  }

  const track = musicInfoToTrack(kgZeroAudioId)
  assert.equal(track.id, 'kg:hash:CAFEBABE12345678')
  assert.equal(track.singer, 'AC/DC')
  assert.equal(track.durationMs, 215_000)
  assert.equal(track.isPreview, true)
  assert.deepEqual(track.ref, { platform: 'kg', fileHash: 'CAFEBABE12345678' })
})

test('sparse REAL position helpers detect precision exhaustion and rebalance cleanly', () => {
  const first = computeInsertPosition(null, null)
  assert.equal(first.position, SPARSE_POSITION_STEP)
  assert.equal(first.needsRebalance, false)

  // Repeatedly inserting at head eventually triggers rebalance (< 1e-6)
  let head = SPARSE_POSITION_STEP
  let triggeredAt = -1
  for (let i = 1; i <= 60; i++) {
    const res = computeInsertPosition(null, head)
    if (res.needsRebalance) {
      triggeredAt = i
      break
    }
    head = res.position
  }
  assert.ok(triggeredAt > 0 && triggeredAt <= 40, `expected rebalance trigger before IEEE-754 exhaustion, got ${triggeredAt}`)
  assert.equal(needsPositionRebalance(1.0, 1.0 + 1e-7), true)
  assert.equal(needsPositionRebalance(1024.0, 2048.0), false)
  assert.deepEqual(generateRebalancedPositions(3), [1024, 2048, 3072])
})

test('Playlist, QueueOrigin (7 variants), and QueueItem satisfy #13 contracts', () => {
  const playlists: Playlist[] = [
    { id: 'love', kind: 'system', name: 'My Love', stats: { songCount: 10, playCount: 5 } },
    {
      id: 'pl-1',
      kind: 'user',
      parentId: null,
      name: 'Roadtrip',
      description: '',
      coverUrl: null,
      sortOrder: 1024,
      createdAt: 1,
      updatedAt: 2,
      stats: { songCount: 2, playCount: 0 },
    },
    {
      id: 'pl-2',
      kind: 'online',
      parentId: null,
      name: 'Top Chart',
      description: '',
      coverUrl: null,
      sortOrder: 2048,
      createdAt: 1,
      updatedAt: 2,
      stats: { songCount: 50, playCount: 100 },
      sync: {
        sourceKind: 'chart',
        extensionId: 'online-metadata',
        platform: 'wy',
        boardId: '19723756',
        autoSync: true,
        lastSyncedAt: 2,
      },
    },
  ]
  assert.equal(playlists.length, 3)

  const origins: QueueOrigin[] = [
    { kind: 'library', playlistId: 'love' },
    { kind: 'online_playlist', platform: 'wy', listId: '12345' },
    { kind: 'chart', platform: 'tx', boardId: '26' },
    { kind: 'search', query: '晴天', platform: 'all' },
    { kind: 'roam', sessionId: 'sess-1', mode: 'default' },
    { kind: 'download', scope: 'singles', collectionId: null },
    { kind: 'manual' },
  ]
  assert.deepEqual(
    origins.map((o) => o.kind),
    [...CONTRACT_CONSTANTS.queueOriginKinds]
  )

  const item: QueueItem = {
    itemId: 'q-1',
    trackId: 'wy:186016',
    bucket: 'up_next',
    position: 1024,
    origin: origins[5],
    addedAt: 1700000000000,
  }
  assert.equal('played' in item, false)
  assert.equal(item.bucket, 'up_next')
})

test('createDefaultSettings returns isolated fresh instances per hostKind without shared mutation', () => {
  const desktopWin = createDefaultSettings('desktop', { osPlatform: 'windows' })
  const desktopMac = createDefaultSettings('desktop', { osPlatform: 'mac' })
  const webA = createDefaultSettings('web')
  const webB = createDefaultSettings('web')
  const mobile = createDefaultSettings('mobile')

  assert.equal(desktopWin.schemaVersion, 2)
  assert.ok(desktopWin.desktop !== undefined)
  assert.ok(desktopWin.network !== undefined)
  assert.equal(desktopWin.desktop?.tray.themeId, -1)
  assert.equal(desktopWin.playback.lyrics.coverStyle, 'square')
  assert.equal(desktopMac.desktop?.tray.themeId, 0)
  assert.equal(desktopMac.desktop?.transparentWindow, false)

  // Web & Mobile omit desktop/network sections
  assert.equal(webA.desktop, undefined)
  assert.equal(webA.network, undefined)
  assert.equal(mobile.desktop, undefined)
  assert.equal(mobile.network, undefined)

  // Mutation isolation
  webA.playback.volume = 0.25
  webA.audioEffects.eq.hz31 = 6
  assert.equal(webB.playback.volume, 1)
  assert.equal(webB.audioEffects.eq.hz31, 0)

  // Web writable section whitelist replaces legacy IGINORE_KEYS
  assert.equal(isWebWritableSettingsSection('playback'), true)
  assert.equal(isWebWritableSettingsSection('audioEffects'), true)
  assert.equal(isWebWritableSettingsSection('desktop'), false)
  assert.equal(isWebWritableSettingsSection('network'), false)
  assert.equal(WEB_WRITABLE_SETTINGS_SECTIONS.length, 5)
})

test('layered AppSettings flat<->layered conversion, proxy port validation, section KV persistence, and Web ACL whitelist', () => {
  assert.equal(parseProxyPort(7890), 7890)
  assert.equal(parseProxyPort('8080'), 8080)
  assert.equal(parseProxyPort(0), null)
  assert.equal(parseProxyPort(65536), null)
  assert.equal(parseProxyPort(-1), null)
  assert.equal(parseProxyPort('not-a-port'), null)
  assert.equal(parseProxyPort(''), null)

  // Desktop lossless flat <-> layered round-trip across all 7 sections
  const desktopBase = createDefaultSettings('desktop', { osPlatform: 'mac' })
  const patchedDesktop = applyFlatSettingsPatch(
    desktopBase,
    {
      'common.langId': 'zh-cn',
      'player.volume': 0.65,
      'player.playQuality': 'flac24bit',
      'player.soundEffect.biquadFilter.hz62': 4,
      'theme.id': 'journal-dark',
      'download.fileName': '%name%',
      'common.windowSizeId': 4,
      'desktopLyric.enable': true,
      'network.proxy.enable': true,
      'network.proxy.host': '127.0.0.1',
      'network.proxy.port': 7890,
    },
    { hostKind: 'desktop', osPlatform: 'mac' }
  )
  assert.deepEqual(
    patchedDesktop.changedSections.sort(),
    ['audioEffects', 'desktop', 'download', 'general', 'network', 'playback', 'theme']
  )
  const flatDesktop = layeredToFlatSettings(patchedDesktop.settings, { hostKind: 'desktop', osPlatform: 'mac' })
  assert.equal(flatDesktop['network.proxy.port'], 7890)
  assert.equal(flatDesktop['player.volume'], 0.65)
  assert.equal(flatDesktop['desktopLyric.enable'], true)

  const roundTripped = flatToLayeredSettings(flatDesktop, 'desktop', { osPlatform: 'mac' })
  assert.deepEqual(roundTripped, patchedDesktop.settings)

  // Section-keyed KV persistence round-trip
  const desktopKv = settingsToKvSections(patchedDesktop.settings, 'desktop')
  assert.deepEqual(Object.keys(desktopKv).sort(), [
    'audioEffects',
    'desktop',
    'download',
    'general',
    'network',
    'playback',
    'theme',
  ])
  const reloadedDesktop = loadLayeredSettingsFromKv(desktopKv, 'desktop', { osPlatform: 'mac' })
  assert.deepEqual(reloadedDesktop.missingSections, [])
  assert.deepEqual(reloadedDesktop.settings, patchedDesktop.settings)

  // Web whitelist ACL blocks desktop & network writes cleanly (no IGINORE_KEYS hack)
  const webBase = createDefaultSettings('web')
  const patchedWeb = applyFlatSettingsPatch(
    webBase,
    {
      'player.volume': 0.42,
      'common.windowSizeId': 6,
      'desktopLyric.enable': true,
      'tray.enable': false,
      'network.proxy.enable': true,
      'network.proxy.host': '10.0.0.1',
      'network.proxy.port': 9000,
      'extension.ghMirrorHosts': 'https://evil.example',
    },
    { hostKind: 'web', enforceWebWhitelist: true }
  )
  assert.deepEqual(patchedWeb.changedSections, ['playback'])
  assert.deepEqual(patchedWeb.updatedFlat, { 'player.volume': 0.42 })
  assert.deepEqual(patchedWeb.blockedKeys.sort(), [
    'common.windowSizeId',
    'desktopLyric.enable',
    'extension.ghMirrorHosts',
    'network.proxy.enable',
    'network.proxy.host',
    'network.proxy.port',
    'tray.enable',
  ])
  assert.equal(patchedWeb.settings.playback.volume, 0.42)
  assert.equal(patchedWeb.settings.desktop, undefined)
  assert.equal(patchedWeb.settings.network, undefined)

  const webKv = settingsToKvSections(patchedWeb.settings, 'web')
  assert.deepEqual(Object.keys(webKv).sort(), ['audioEffects', 'download', 'general', 'playback', 'theme'])
  assert.equal('desktop' in webKv, false)
  assert.equal('network' in webKv, false)
})
