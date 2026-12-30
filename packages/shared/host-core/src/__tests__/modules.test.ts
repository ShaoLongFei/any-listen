import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import type { DBSeriveTypes, ExtensionSeriveTypes } from '@any-listen/app/modules/worker/utils'
import { LIST_IDS, STORE_NAMES } from '@any-listen/common/constants'

import { createMockHostAdapter } from '../adapter/mockAdapter'
import {
  createCommandModule,
  createHotKeyDataModule,
  createMusicListModule,
  createMusicModule,
  createPlayerModule,
  createResourcesModule,
  migrateCommonSetting,
} from '../modules'

const createMusicInfo = (id: string, picUrl = ''): AnyListen.Music.MusicInfoOnline => {
  return {
    id,
    name: `Song ${id}`,
    singer: 'Artist',
    source: 'kw',
    interval: '03:00',
    meta: {
      songId: id,
      albumName: 'Album',
      picUrl,
      qualitys: [{ type: '128k', size: '3MB' }],
      _qualitys: { '128k': { size: '3MB' } },
    },
  } as unknown as AnyListen.Music.MusicInfoOnline
}

const createPlayMusicInfo = (itemId: string, musicId: string, listId = LIST_IDS.DEFAULT): AnyListen.Player.PlayMusicInfo => {
  return {
    itemId,
    listId,
    musicInfo: createMusicInfo(musicId),
    isTempPlay: false,
    played: false,
    playLater: false,
  } as unknown as AnyListen.Player.PlayMusicInfo
}

test('Drift #1: getMusicUrl preserves traceId on cache miss and getMusicPic writes back musicInfo.meta.picUrl', async () => {
  const savedUrls: Array<Array<{ id: string; url: string }>> = []
  const recordedPlayUrls: Array<{ id: string; quality: string }> = []
  const recordedCovers: string[] = []
  let cachedUrl: string | null = null

  const harness = createMockHostAdapter({
    setting: { 'player.playQuality': '320k' } as Partial<AnyListen.AppSetting>,
    workers: {
      dbService: {
        getMusicUrl: async () => cachedUrl,
        musicUrlSave: async (items: Array<{ id: string; url: string }>) => {
          savedUrls.push(items)
        },
        getPlayerLyric: async () => ({ lyric: '' }),
        rawLyricSave: async () => {},
      } as unknown as DBSeriveTypes,
    },
  })

  const music = createMusicModule(harness.adapter, {
    resolveDownloadedPlaybackUrl: async () => null,
    resolveDownloadedCoverUrl: async () => null,
    getMusicUrlResource: async ({ quality }) => ({ url: 'https://example.com/audio.mp3', quality: quality ?? '320k' }),
    getMusicPicResource: async () => 'https://example.com/cover.jpg',
    trackCacheStore: {
      recordPlayUrl: (_musicInfo: AnyListen.Music.MusicInfo, id: string, quality: string) => {
        recordedPlayUrls.push({ id, quality })
      },
      recordCover: (_musicInfo: AnyListen.Music.MusicInfo, url: string) => {
        recordedCovers.push(url)
      },
      getCoverUrl: () => null,
      recordLyric: () => {},
    },
  })

  const song = createMusicInfo('track-1', '')
  const urlInfo = await music.getMusicUrl({
    musicInfo: song,
    traceId: 'trace-42',
  })

  assert.equal(urlInfo.url, 'https://example.com/audio.mp3')
  assert.equal(urlInfo.quality, '320k')
  assert.equal(urlInfo.isFromCache, false)
  assert.equal(urlInfo.traceId, 'trace-42')
  assert.equal(savedUrls.length, 1)
  assert.equal(recordedPlayUrls.length, 1)
  assert.equal(recordedPlayUrls[0].quality, '320k')

  // Cache hit also preserves traceId
  cachedUrl = 'https://example.com/cached.mp3'
  const cachedUrlInfo = await music.getMusicUrl({
    musicInfo: song,
    traceId: 'trace-99',
  })
  assert.equal(cachedUrlInfo.isFromCache, true)
  assert.equal(cachedUrlInfo.traceId, 'trace-99')

  // getMusicPic writes back musicInfo.meta.picUrl on cache miss
  const picInfo = await music.getMusicPic({ musicInfo: song })
  assert.equal(picInfo.url, 'https://example.com/cover.jpg')
  assert.equal(picInfo.isFromCache, false)
  assert.equal(song.meta.picUrl, 'https://example.com/cover.jpg')
  assert.deepEqual(recordedCovers, ['https://example.com/cover.jpg'])
})

test('music module getCachedLyricInfo, saveLyricInfo, and getLyricInfo handle cache and remote fallback', async () => {
  const lyricDb = new Map<string, AnyListen.Music.LyricInfo>()
  const harness = createMockHostAdapter({
    workers: {
      dbService: {
        getPlayerLyric: async (id: string) => lyricDb.get(id) ?? { lyric: '' },
        rawLyricSave: async (id: string, info: AnyListen.Music.LyricInfo) => {
          lyricDb.set(id, info)
        },
      } as unknown as DBSeriveTypes,
    },
  })

  const music = createMusicModule(harness.adapter, {
    getMusicLyricResource: async () => ({
      name: 'Song lyric-1',
      singer: 'Artist',
      interval: '03:00',
      lyric: '[00:01.00]Hello',
      tlyric: '',
      rlyric: '',
      awlrc: '',
    }),
    trackCacheStore: {
      recordPlayUrl: () => {},
      recordCover: () => {},
      getCoverUrl: () => null,
      recordLyric: () => {},
    },
  })

  const song = createMusicInfo('lyric-1')
  assert.equal(await music.getCachedLyricInfo(song), null)

  const remote = await music.getLyricInfo({ musicInfo: song })
  assert.equal(remote.isFromCache, false)
  assert.equal(remote.info.lyric, '[00:01.00]Hello')
  await new Promise((resolve) => setImmediate(resolve))

  const cached = await music.getCachedLyricInfo(song)
  assert.equal(cached?.lyric, '[00:01.00]Hello')

  const hit = await music.getLyricInfo({ musicInfo: song })
  assert.equal(hit.isFromCache, true)
  assert.equal(hit.info.lyric, '[00:01.00]Hello')
})

test('Drift #3: player module skips setPlayTime when player.isSavePlayTime is false and isolates prevCollectStatus by accountId', async (t) => {
  const savedTimes: number[] = []
  const collectStatuses: Array<{ accountId: string | null; status: boolean }> = []
  const playTimeSaved: number[] = []
  const lovedByAccount = new Map<string, Set<string>>([
    ['acct-a', new Set(['song-1'])],
    ['acct-b', new Set()],
  ])
  let currentPlayMusic: AnyListen.Player.PlayMusicInfo | null = createPlayMusicInfo('item-1', 'song-1')
  let playMusicInfoState: AnyListen.Player.PlayMusicInfo | null = null

  const fakePlayerEmitter = new EventEmitter()
  const fakePlayerEvent = Object.assign(fakePlayerEmitter, {
    collectStatus(status: boolean) {
      collectStatuses.push({ accountId: harness.adapter.getAccountId(), status })
      fakePlayerEmitter.emit('collectStatus', status)
    },
    async playListAction(action: AnyListen.IPCPlayer.PlayListAction) {
      fakePlayerEmitter.emit('playListAction', action)
    },
    async playHistoryListAction(action: AnyListen.IPCPlayer.PlayHistoryListAction) {
      fakePlayerEmitter.emit('playHistoryListAction', action)
    },
  })
  const fakeMusicListEvent = new EventEmitter()

  const harness = createMockHostAdapter({
    accountId: 'acct-a',
    setting: {
      'player.isSavePlayTime': false,
      'list.addMusicLocationType': 'top',
    } as Partial<AnyListen.AppSetting>,
    workers: {
      dbService: {
        getPlayList: async () => (currentPlayMusic ? [currentPlayMusic] : []),
        getListMusics: async () => [],
        checkListExistMusic: async (_listId: string, musicId: string) => {
          const id = harness.adapter.getAccountId() ?? '__default__'
          return lovedByAccount.get(id)?.has(musicId) ?? false
        },
        queryMetadataPlayListInfo: async () => ({ listId: LIST_IDS.DEFAULT, source: null }),
        queryMetadataPlayHistoryList: async () => [],
      } as unknown as DBSeriveTypes,
    },
  })

  const player = createPlayerModule(harness.adapter, {
    initPlayerModule: () => {},
    getPlayInfo: async () => ({ index: 0, time: 0, maxTime: 180, historyIndex: -1, lastTrackId: null, isLinkedList: false }),
    getPlayMusicInfo: () => playMusicInfoState,
    setPlayMusicInfo: (info) => {
      playMusicInfoState = info
    },
    setPlayMusic: async () => {},
    setPlayInfo: async () => {},
    setPlayTime: async (time: number) => {
      savedTimes.push(time)
      playTimeSaved.push(time)
    },
    playerEvent: fakePlayerEvent as unknown as typeof player.playerEvent,
    musicListEvent: fakeMusicListEvent as unknown as NonNullable<Parameters<typeof createPlayerModule>[1]>['musicListEvent'],
    sendMusicListAction: async () => {},
  })

  const cleanup = await player.initPlayer()
  t.after(cleanup)

  // With player.isSavePlayTime = false, progress must NOT persist play time
  fakePlayerEvent.emit('progress', { nowPlayTime: 42, maxPlayTime: 180 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(savedTimes, [])

  // Turn player.isSavePlayTime on dynamically -> progress MUST persist play time
  await harness.adapter.updateSetting({ 'player.isSavePlayTime': true } as Partial<AnyListen.AppSetting>)
  fakePlayerEvent.emit('progress', { nowPlayTime: 55, maxPlayTime: 180 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(playTimeSaved, [55])

  // Switch between acct-a and acct-b to verify prevCollectStatus isolation
  harness.setAccountId('acct-a')
  fakePlayerEvent.emit('musicChanged', 0, -1, null)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(collectStatuses, [{ accountId: 'acct-a', status: true }])

  // acct-b has song-1 NOT loved; list_music_changed on LOVE must emit false (not suppressed by acct-a's true)
  harness.setAccountId('acct-b')
  fakeMusicListEvent.emit('list_music_changed', [LIST_IDS.LOVE])
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(collectStatuses, [
    { accountId: 'acct-a', status: true },
    { accountId: 'acct-b', status: false },
  ])

  // Emitting list_music_changed again for acct-b with same status (false) must be deduped
  fakeMusicListEvent.emit('list_music_changed', [LIST_IDS.LOVE])
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(collectStatuses.length, 2)

  // Emitting list_music_changed for acct-a with same status (true) must still be deduped using acct-a's own map entry
  harness.setAccountId('acct-a')
  fakeMusicListEvent.emit('list_music_changed', [LIST_IDS.LOVE])
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(collectStatuses.length, 2)

  // getPlayInfo returns account-aware isCollect
  const infoA = await player.getPlayInfo()
  assert.equal(infoA.isCollect, true)
  harness.setAccountId('acct-b')
  const infoB = await player.getPlayInfo()
  assert.equal(infoB.isCollect, false)

  // No track case
  currentPlayMusic = null
  const emptyInfo = await player.getPlayInfo()
  assert.equal(emptyInfo.isCollect, false)
})

test('musicList module binds scroll store, delegates getListsCover, and clears cache on list events', async (t) => {
  let capturedGetScroll: (() => Promise<AnyListen.List.ListPositionInfo>) | undefined
  let capturedSaveScroll: ((info: AnyListen.List.ListPositionInfo) => Promise<void>) | undefined
  const clearedIds: Array<string | undefined> = []
  let syncTaskStarted = 0

  const fakeMusicListEvent = new EventEmitter()
  const harness = createMockHostAdapter({
    accountId: 'acct-list',
    workers: {
      dbService: {} as DBSeriveTypes,
    },
  })

  const fakeMusic = {
    getMusicPic: async () => ({ url: 'https://example.com/list-cover.jpg', isFromCache: false }),
  }

  const musicList = createMusicListModule(harness.adapter, fakeMusic as unknown as ReturnType<typeof createMusicModule>, {
    initMusicList: async (_db, getScroll, saveScroll) => {
      capturedGetScroll = getScroll
      capturedSaveScroll = saveScroll
    },
    getListsCover: async (ids, getMusicPic) => {
      const result: Record<string, string | null | undefined> = {}
      for (const id of ids) {
        result[id] = (await getMusicPic({ musicInfo: createMusicInfo(id), listId: id })).url
      }
      return result
    },
    clearListCoverCache: (id) => {
      clearedIds.push(id)
    },
    runSyncUserListTask: () => {
      syncTaskStarted += 1
    },
    musicListEvent: fakeMusicListEvent as unknown as NonNullable<
      Parameters<typeof createMusicListModule>[2]
    >['musicListEvent'],
  })

  const cleanup = await musicList.initMusicList()
  t.after(cleanup)

  assert.ok(capturedGetScroll)
  assert.ok(capturedSaveScroll)
  await capturedSaveScroll({ default: 120 })
  assert.deepEqual(await capturedGetScroll(), { default: 120 })
  assert.deepEqual(harness.getStoreData(STORE_NAMES.LIST_SCROLL_POSITION, 'acct-list'), { default: 120 })

  const covers = await musicList.getListsCover(['l1', 'l2'])
  assert.deepEqual(covers, {
    l1: 'https://example.com/list-cover.jpg',
    l2: 'https://example.com/list-cover.jpg',
  })

  fakeMusicListEvent.emit('list_data_overwrite')
  fakeMusicListEvent.emit('listAction', { action: 'list_music_add', data: { id: 'l1' } })
  fakeMusicListEvent.emit('listAction', { action: 'list_music_move', data: { fromId: 'l1', toId: 'l2' } })
  fakeMusicListEvent.emit('listAction', { action: 'list_music_clear', data: ['l3', 'l4'] })
  assert.deepEqual(clearedIds, [undefined, 'l1', 'l1', 'l2', 'l3', 'l4'])

  harness.emitAppInited()
  assert.equal(syncTaskStarted, 1)
})

test('resources module initializes source scores, roam engine, and extension resources with host adapter', async () => {
  const calls: string[] = []
  let capturedRoamCallbacks:
    | { getSeedSnapshot: () => Promise<unknown>; saveProfile: (profile: unknown) => Promise<void> }
    | undefined
  const fakeExtService = { marker: 'ext' } as unknown as ExtensionSeriveTypes

  const harness = createMockHostAdapter({
    dataPath: '/custom/data',
    workers: {
      dbService: {
        getRoamSeedSnapshot: async () => {
          calls.push('getRoamSeedSnapshot')
          return { tracks: [] }
        },
        saveRoamProfile: async () => {
          calls.push('saveRoamProfile')
        },
      } as unknown as DBSeriveTypes,
      extensionService: fakeExtService,
    },
  })

  const resources = createResourcesModule(harness.adapter, {
    initSourceScores: (async (dataPath: string) => {
      calls.push(`initSourceScores:${dataPath}`)
    }) as unknown as NonNullable<Parameters<typeof createResourcesModule>[1]>['initSourceScores'],
    initRoamEngine: (async (dataPath: string, callbacks: typeof capturedRoamCallbacks) => {
      calls.push(`initRoamEngine:${dataPath}`)
      capturedRoamCallbacks = callbacks
    }) as unknown as NonNullable<Parameters<typeof createResourcesModule>[1]>['initRoamEngine'],
    initResources: (ext) => {
      assert.equal(ext, fakeExtService)
      calls.push('initResources')
    },
  })

  await resources.initResources()
  assert.deepEqual(calls, ['initSourceScores:/custom/data', 'initRoamEngine:/custom/data', 'initResources'])
  assert.ok(capturedRoamCallbacks)
  await capturedRoamCallbacks.getSeedSnapshot()
  await capturedRoamCallbacks.saveProfile({})
  assert.deepEqual(calls.slice(3), ['getRoamSeedSnapshot', 'saveRoamProfile'])
})

test('command module routes main, viewMain, and extension commands and listens to hot_key_down', async (t) => {
  const dispatched: Array<{ type: string; command: string; args: unknown[] }> = []
  const fakeHotKeyEvent = new EventEmitter()
  const fakeCommandEvent = {
    mainCommand: async (command: string, ...args: unknown[]) => {
      dispatched.push({ type: 'main', command, args })
    },
    viewMainCommand: async (command: string, ...args: unknown[]) => {
      dispatched.push({ type: 'viewMain', command, args })
    },
    extensionCommand: async (command: string, args: unknown[]) => {
      dispatched.push({ type: 'extension', command, args })
    },
  }

  const commandModule = createCommandModule(
    {
      getHotKeyConfig: () => ({
        local: { enable: true, keys: {} },
        global: { enable: true, keys: { 'mod+alt+f5': 'playToggle' } },
      }),
    },
    {
      commandEvent: fakeCommandEvent as unknown as NonNullable<Parameters<typeof createCommandModule>[1]>['commandEvent'],
      hotKeyEvent: fakeHotKeyEvent as unknown as NonNullable<Parameters<typeof createCommandModule>[1]>['hotKeyEvent'],
    }
  )

  const cleanup = await commandModule.initCommand()
  t.after(cleanup)

  await commandModule.executeCommand('hide')
  await commandModule.executeCommand('playToggle', 'extra')
  await commandModule.executeCommand('ext.custom.action', 1, 2)
  assert.deepEqual(dispatched, [
    { type: 'main', command: 'hide', args: [] },
    { type: 'viewMain', command: 'playToggle', args: ['extra'] },
    { type: 'extension', command: 'ext.custom.action', args: [1, 2] },
  ])

  fakeHotKeyEvent.emit('hot_key_down', 'mod+alt+f5')
  fakeHotKeyEvent.emit('hot_key_down', 'unbound')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(dispatched[3], { type: 'viewMain', command: 'playToggle', args: [] })
  assert.equal(dispatched.length, 4)
})

test('hotKey data module clones default config and isolates throttled saves by accountId', async () => {
  const defaultHotKey: AnyListen.HotKey.HotKeyConfigAll = {
    local: { enable: true, keys: { f1: 'focusSearchInput' } },
    global: { enable: false, keys: { 'mod+alt+f5': 'playToggle' } },
  }
  const harness = createMockHostAdapter({ accountId: 'acct-a' })
  const hotKeyData = createHotKeyDataModule(harness.adapter, defaultHotKey)

  const cfgA = await hotKeyData.getHotKeyConfig()
  assert.deepEqual(cfgA, defaultHotKey)
  cfgA.local.keys.f1 = 'mutated'
  assert.equal(defaultHotKey.local.keys.f1, 'focusSearchInput')

  hotKeyData.saveHotKeyConfig({
    local: { enable: true, keys: { f2: 'playToggle' } },
    global: { enable: true, keys: {} },
  })
  harness.setAccountId('acct-b')
  hotKeyData.saveHotKeyConfig({
    local: { enable: false, keys: { f3: 'next' } },
    global: { enable: false, keys: {} },
  })

  await new Promise((resolve) => setTimeout(resolve, 160))

  const storeA = harness.getStoreData(STORE_NAMES.HOTKEY, 'acct-a')
  const storeB = harness.getStoreData(STORE_NAMES.HOTKEY, 'acct-b')
  assert.deepEqual((storeA.local as AnyListen.HotKey.HotKeyConfig).keys, { f2: 'playToggle' })
  assert.deepEqual((storeA.global as AnyListen.HotKey.HotKeyConfig).enable, true)
  assert.deepEqual((storeB.local as AnyListen.HotKey.HotKeyConfig).keys, { f3: 'next' })
  assert.deepEqual((storeB.global as AnyListen.HotKey.HotKeyConfig).enable, false)
})

test('migrateCommonSetting preserves Web 1.0.1 defaults and Desktop 1.0.2 desktopLyric.multiLine migration via host hook', () => {
  // Web 1.0.1
  const webInput: Record<string, unknown> = {
    version: '1.0.1',
    'playDetail.style.fontSize': 100,
    'playDetail.style.fontWeight': true,
    'playDetail.isDelayScroll': true,
  }
  const webMigrated = migrateCommonSetting(webInput, {
    migrateHostVersion(setting) {
      setting['extension.ghMirrorHosts'] = 'https://mirror.example'
      setting['network.proxy.enable'] = true
      setting['network.proxy.host'] = '127.0.0.1'
      setting['network.proxy.port'] = '7890'
    },
  })
  assert.equal(webInput.version, '1.0.1') // does not mutate input
  assert.equal(webMigrated.version, '1.0.4')
  assert.equal(webMigrated['player.isPlayAwlrc'], true)
  assert.equal(webMigrated['player.isSavePlayTime'], true)
  assert.equal(webMigrated['playDetail.style.fontSize'], 80)
  assert.equal(webMigrated['playDetail.style.fontWeight'], false)
  assert.equal(webMigrated['playDetail.isDelayScroll'], false)
  assert.equal(webMigrated['extension.ghMirrorHosts'], 'https://mirror.example')
  assert.equal(webMigrated['network.proxy.enable'], true)
  assert.equal(webMigrated['onlineResource.enable'], true)
  assert.equal(webMigrated['common.tryAutoUpdate'], false)

  // Desktop 1.0.2 -> 1.0.3 -> 1.0.4
  const desktopInput: Record<string, unknown> = {
    version: '1.0.2',
    'desktopLyric.width': 640,
    'desktopLyric.style.fontSize': 28,
    'playDetail.style.fontSize': 100,
    'playDetail.style.fontWeight': true,
    'playDetail.isDelayScroll': true,
  }
  const desktopMigrated = migrateCommonSetting(desktopInput, {
    migrateHostVersion(setting) {
      if (setting.version === '1.0.2') {
        setting.version = '1.0.3'
        if (setting['desktopLyric.width'] !== undefined) {
          setting['desktopLyric.multiLine.width'] = setting['desktopLyric.width']
        }
        if (setting['desktopLyric.style.fontSize'] !== undefined) {
          setting['desktopLyric.multiLine.style.fontSize'] = setting['desktopLyric.style.fontSize']
        }
      }
    },
  })
  assert.equal(desktopMigrated.version, '1.0.4')
  assert.equal(desktopMigrated['desktopLyric.multiLine.width'], 640)
  assert.equal(desktopMigrated['desktopLyric.multiLine.style.fontSize'], 28)
  assert.equal(desktopMigrated['playDetail.style.fontSize'], 80)
  assert.equal(desktopMigrated['onlineResource.enable'], true)
  assert.equal(desktopMigrated['common.tryAutoUpdate'], false)

  // 1.0.0 full fallthrough
  const v100 = migrateCommonSetting({
    version: '1.0.0',
    'common.playBarProgressStyle': 'mini',
    'playDetail.style.fontSize': 120,
    'playDetail.style.align': 'center',
  })
  assert.equal(v100.version, '1.0.4')
  assert.equal(v100['common.playBarProgressStyle'], 'centerControl')
  assert.equal(v100['playDetail.style.fontSize'], 100)
  assert.equal(v100['playDetail.style.align'], 'left')
  assert.equal(v100['player.isPlayAwlrc'], true)
  assert.equal(v100['player.isSavePlayTime'], true)
})
