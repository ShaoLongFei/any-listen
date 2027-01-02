import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import type { DBServiceTypes, ExtensionServiceTypes } from '@koda/app/modules/worker/utils'
import { LIST_IDS, STORE_NAMES } from '@koda/common/constants'

import { createMockHostAdapter } from '../adapter/mockAdapter'
import { createSharedMainHandlers } from '../handlers'
import {
  createCommandModule,
  createExtensionExposeFuncs,
  createExtensionModule,
  createHotKeyDataModule,
  createMusicListModule,
  createMusicModule,
  createPlayerModule,
  createResourcesModule,
  createSharedHostModules,
} from '../modules'

const createMusicInfo = (id: string, picUrl = ''): Koda.Music.MusicInfoOnline => {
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
  } as unknown as Koda.Music.MusicInfoOnline
}

const createPlayMusicInfo = (itemId: string, musicId: string, listId = LIST_IDS.DEFAULT): Koda.Player.PlayMusicInfo => {
  return {
    itemId,
    listId,
    musicInfo: createMusicInfo(musicId),
    isTempPlay: false,
    played: false,
    playLater: false,
  } as unknown as Koda.Player.PlayMusicInfo
}

test('Drift #1: getMusicUrl preserves traceId on cache miss and getMusicPic writes back musicInfo.meta.picUrl', async () => {
  const savedUrls: Array<Array<{ id: string; url: string }>> = []
  const recordedPlayUrls: Array<{ id: string; quality: string }> = []
  const recordedCovers: string[] = []
  let cachedUrl: string | null = null

  const harness = createMockHostAdapter({
    setting: { 'player.playQuality': '320k' } as Partial<Koda.AppSetting>,
    workers: {
      dbService: {
        getMusicUrl: async () => cachedUrl,
        musicUrlSave: async (items: Array<{ id: string; url: string }>) => {
          savedUrls.push(items)
        },
        getPlayerLyric: async () => ({ lyric: '' }),
        rawLyricSave: async () => {},
      } as unknown as DBServiceTypes,
    },
  })

  const music = createMusicModule(harness.adapter, {
    resolveDownloadedPlaybackUrl: async () => null,
    resolveDownloadedCoverUrl: async () => null,
    getMusicUrlResource: async ({ quality }) => ({ url: 'https://example.com/audio.mp3', quality: quality ?? '320k' }),
    getMusicPicResource: async () => 'https://example.com/cover.jpg',
    trackCacheStore: {
      recordPlayUrl: (_musicInfo: Koda.Music.MusicInfo, id: string, quality: string) => {
        recordedPlayUrls.push({ id, quality })
      },
      recordCover: (_musicInfo: Koda.Music.MusicInfo, url: string) => {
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

  // Pre-existing unverified meta.picUrl must NOT poison trackCacheStore.recordCover
  const songWithUnverifiedPic = createMusicInfo('track-unverified', 'https://example.com/unverified.jpg')
  const unverifiedInfo = await music.getMusicPic({ musicInfo: songWithUnverifiedPic })
  assert.equal(unverifiedInfo.isFromCache, true)
  assert.equal(unverifiedInfo.url, 'https://example.com/unverified.jpg')
  assert.deepEqual(recordedCovers, ['https://example.com/cover.jpg'])
})

test('music module getCachedLyricInfo, saveLyricInfo, and getLyricInfo handle cache and remote fallback', async () => {
  const lyricDb = new Map<string, Koda.Music.LyricInfo>()
  const harness = createMockHostAdapter({
    workers: {
      dbService: {
        getPlayerLyric: async (id: string) => lyricDb.get(id) ?? { lyric: '' },
        rawLyricSave: async (id: string, info: Koda.Music.LyricInfo) => {
          lyricDb.set(id, info)
        },
      } as unknown as DBServiceTypes,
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

  // Plain unsynced lyrics must not be persisted into cached_lyrics or recorded as hasLyric=true
  const recordedLyrics: string[] = []
  const unsyncedMusic = createMusicModule(harness.adapter, {
    getMusicLyricResource: async () => ({
      name: 'Unsynced',
      singer: 'Artist',
      interval: '03:00',
      lyric: 'Pure plain text [1: Remix 2024] without timestamps',
    }),
    trackCacheStore: {
      recordPlayUrl: () => {},
      recordCover: () => {},
      getCoverUrl: () => null,
      recordLyric: (m: Koda.Music.MusicInfo) => {
        recordedLyrics.push(m.id)
      },
    },
  })
  const unsyncedSong = createMusicInfo('lyric-unsynced')
  const unsyncedRes = await unsyncedMusic.getLyricInfo({ musicInfo: unsyncedSong })
  assert.equal(unsyncedRes.isFromCache, false)
  assert.equal(unsyncedRes.info.lyric, 'Pure plain text [1: Remix 2024] without timestamps')
  assert.equal(lyricDb.has('lyric-unsynced'), false)
  assert.deepEqual(recordedLyrics, [])
  assert.equal(await unsyncedMusic.getCachedLyricInfo(unsyncedSong), null)
})

test('Drift #3: player module skips setPlayTime when player.isSavePlayTime is false and isolates prevCollectStatus by accountId', async (t) => {
  const savedTimes: number[] = []
  const collectStatuses: Array<{ accountId: string | null; status: boolean }> = []
  const playTimeSaved: number[] = []
  const lovedByAccount = new Map<string, Set<string>>([
    ['acct-a', new Set(['song-1'])],
    ['acct-b', new Set()],
  ])
  let currentPlayMusic: Koda.Player.PlayMusicInfo | null = createPlayMusicInfo('item-1', 'song-1')
  let playMusicInfoState: Koda.Player.PlayMusicInfo | null = null

  const fakePlayerEmitter = new EventEmitter()
  const fakePlayerEvent = Object.assign(fakePlayerEmitter, {
    collectStatus(status: boolean) {
      collectStatuses.push({ accountId: harness.adapter.getAccountId(), status })
      fakePlayerEmitter.emit('collectStatus', status)
    },
    async playListAction(action: Koda.IPCPlayer.PlayListAction) {
      fakePlayerEmitter.emit('playListAction', action)
    },
    async playHistoryListAction(action: Koda.IPCPlayer.PlayHistoryListAction) {
      fakePlayerEmitter.emit('playHistoryListAction', action)
    },
  })
  const fakeMusicListEvent = new EventEmitter()

  const harness = createMockHostAdapter({
    accountId: 'acct-a',
    setting: {
      'player.isSavePlayTime': false,
      'list.addMusicLocationType': 'top',
    } as Partial<Koda.AppSetting>,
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
      } as unknown as DBServiceTypes,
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
  await harness.adapter.updateSetting({ 'player.isSavePlayTime': true } as Partial<Koda.AppSetting>)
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
  let capturedGetScroll: (() => Promise<Koda.List.ListPositionInfo>) | undefined
  let capturedSaveScroll: ((info: Koda.List.ListPositionInfo) => Promise<void>) | undefined
  const clearedIds: Array<string | undefined> = []
  let syncTaskStarted = 0

  const fakeMusicListEvent = new EventEmitter()
  const harness = createMockHostAdapter({
    accountId: 'acct-list',
    workers: {
      dbService: {} as DBServiceTypes,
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
  const fakeExtService = { marker: 'ext' } as unknown as ExtensionServiceTypes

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
      } as unknown as DBServiceTypes,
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

test('command module handles async getHotKeyConfig resolution, rejection, and rejected command execution without unhandled rejections', async (t) => {
  const unhandled: unknown[] = []
  const onUnhandledRejection = (reason: unknown) => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandledRejection)
  t.after(() => {
    process.off('unhandledRejection', onUnhandledRejection)
  })

  const dispatched: Array<{ type: string; command: string; args: unknown[] }> = []
  const fakeHotKeyEvent = new EventEmitter()
  let shouldRejectCommand = false
  const fakeCommandEvent = {
    mainCommand: async (command: string, ...args: unknown[]) => {
      dispatched.push({ type: 'main', command, args })
    },
    viewMainCommand: async (command: string, ...args: unknown[]) => {
      if (shouldRejectCommand) throw new Error('command failed')
      dispatched.push({ type: 'viewMain', command, args })
    },
    extensionCommand: async (command: string, args: unknown[]) => {
      dispatched.push({ type: 'extension', command, args })
    },
  }

  let shouldRejectConfig = false
  const commandModule = createCommandModule(
    {
      getHotKeyConfig: () =>
        shouldRejectConfig
          ? Promise.reject(new Error('hotkey config failed'))
          : Promise.resolve({
              local: { enable: true, keys: {} },
              global: { enable: true, keys: { 'mod+alt+f6': 'playToggle' } },
            }),
    },
    {
      commandEvent: fakeCommandEvent as unknown as NonNullable<Parameters<typeof createCommandModule>[1]>['commandEvent'],
      hotKeyEvent: fakeHotKeyEvent as unknown as NonNullable<Parameters<typeof createCommandModule>[1]>['hotKeyEvent'],
    }
  )

  const cleanup = await commandModule.initCommand()
  t.after(cleanup)

  // Async resolved config dispatches command cleanly
  fakeHotKeyEvent.emit('hot_key_down', 'mod+alt+f6')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(dispatched, [{ type: 'viewMain', command: 'playToggle', args: [] }])

  // Rejected async getHotKeyConfig must not trigger unhandledRejection
  shouldRejectConfig = true
  fakeHotKeyEvent.emit('hot_key_down', 'mod+alt+f6')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(dispatched.length, 1)

  // Rejected command execution must not trigger unhandledRejection
  shouldRejectConfig = false
  shouldRejectCommand = true
  fakeHotKeyEvent.emit('hot_key_down', 'mod+alt+f6')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(dispatched.length, 1)

  assert.deepEqual(unhandled, [])
})

test('hotKey data module clones default config and isolates throttled saves by accountId', async () => {
  const defaultHotKey: Koda.HotKey.HotKeyConfigAll = {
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
  assert.deepEqual((storeA.local as Koda.HotKey.HotKeyConfig).keys, { f2: 'playToggle' })
  assert.deepEqual((storeA.global as Koda.HotKey.HotKeyConfig).enable, true)
  assert.deepEqual((storeB.local as Koda.HotKey.HotKeyConfig).keys, { f3: 'next' })
  assert.deepEqual((storeB.global as Koda.HotKey.HotKeyConfig).enable, false)
})

// Legacy migrateCommonSetting was removed in Phase 2 in favor of layered AppSettings (@koda/domain/settings).

test('createExtensionModule forwards config/locale/proxy/player/list events to extensionService and honors ghMirrorHosts update only when allowed', async (t) => {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const logsOut: Koda.Extension.LogInfo[] = []
  let allowRuntimeMirrorUpdate = false
  let registeredCommandHandler: ((command: string, ...args: unknown[]) => unknown) | undefined
  let unregistered = false

  const fakePlayerEvent = Object.assign(new EventEmitter(), {
    playerAction: () => {},
    playListAction: async () => {},
    playHistoryListAction: async () => {},
  })
  const fakeMusicListEvent = new EventEmitter()
  const fakeExtensionEvent = Object.assign(new EventEmitter(), {
    setup: (service: unknown) => {
      calls.push({ method: 'extensionEvent.setup', args: [service] })
    },
    extensionEvent: () => {},
  })
  const fakeExtensionState = {
    extensionDir: '',
    crashMessage: 'boom' as string | null,
    resources: { resources: {}, listProvider: [], commands: [] },
  }
  const fakeCommandEvent = {
    register: (_name: string, handler: (command: string, ...args: unknown[]) => unknown) => {
      registeredCommandHandler = handler
      return () => {
        unregistered = true
      }
    },
  }

  const fakeExtensionService = {
    setExtensionState: async (state: unknown) => {
      calls.push({ method: 'setExtensionState', args: [state] })
    },
    loadLocalExtensions: async () => {
      calls.push({ method: 'loadLocalExtensions', args: [] })
    },
    startExtensions: async () => {
      calls.push({ method: 'startExtensions', args: [] })
    },
    updateOnlineExtensionListHost: async (host: string) => {
      calls.push({ method: 'updateOnlineExtensionListHost', args: [host] })
    },
    updateGHMirrorHosts: async (host: string) => {
      calls.push({ method: 'updateGHMirrorHosts', args: [host] })
    },
    updateEnableDebug: async (enable: boolean) => {
      calls.push({ method: 'updateEnableDebug', args: [enable] })
    },
    updateLocale: async (locale: Koda.Locale) => {
      calls.push({ method: 'updateLocale', args: [locale] })
    },
    updateProxy: async (host: string, port: string) => {
      calls.push({ method: 'updateProxy', args: [host, port] })
    },
    playerEvent: async (event: unknown) => {
      calls.push({ method: 'playerEvent', args: [event] })
    },
    playListAction: async (action: unknown) => {
      calls.push({ method: 'playListAction', args: [action] })
    },
    playHistoryListAction: async (action: unknown) => {
      calls.push({ method: 'playHistoryListAction', args: [action] })
    },
    musicListAction: async (action: unknown) => {
      calls.push({ method: 'musicListAction', args: [action] })
    },
    executeCommand: async (command: string, args: unknown[]) => {
      calls.push({ method: 'executeCommand', args: [command, args] })
      return 'cmd-result'
    },
    getLocalExtensionList: async () => [{ id: 'ext-1' }],
    getResourceList: async () => ({ resources: {}, listProvider: [], commands: [] }),
    getNewVersionInfo: async () => [],
    getExtensionLastLogs: async (id?: string) => (id ? `logs:${id}` : 'logs:all'),
    clearExtensionLogs: async (id?: string) => {
      calls.push({ method: 'clearExtensionLogs', args: [id] })
    },
    getAllExtensionSettings: async () => ({}),
    getExtensionConfigValues: async (extId: string, fields: string[]) => ({ extId, fields }),
    updateExtensionSettings: async (extId: string, config: Record<string, unknown>) => {
      calls.push({ method: 'updateExtensionSettings', args: [extId, config] })
    },
    downloadAndParseExtension: async (url: string, manifest?: unknown) => ({ url, manifest }),
    installExtension: async (ext: unknown) => ext,
    updateExtension: async (ext: unknown) => ext,
    startExtension: async (id: string) => {
      calls.push({ method: 'startExtension', args: [id] })
    },
    enableExtension: async (id: string) => {
      calls.push({ method: 'enableExtension', args: [id] })
    },
    disableExtension: async (id: string) => {
      calls.push({ method: 'disableExtension', args: [id] })
    },
    restartExtension: async (id: string) => {
      calls.push({ method: 'restartExtension', args: [id] })
    },
    uninstallExtension: async (id: string) => {
      calls.push({ method: 'uninstallExtension', args: [id] })
    },
    getOnlineExtensionList: async (filter: unknown) => filter,
    getOnlineExtensionDetail: async (id: string) => id,
    getOnlineCategories: async () => ['music'],
    getOnlineTags: async () => ['tag'],
  } as unknown as ExtensionServiceTypes

  const harness = createMockHostAdapter({
    kind: 'web',
    dataPath: '/mock/ext-data',
    setting: {
      'common.langId': 'zh-cn',
      'common.enableDebug': false,
      'extension.onlineExtensionHost': 'https://ext.example.com',
      'extension.ghMirrorHosts': 'https://setting-mirror.example',
    } as Partial<Koda.AppSetting>,
    workers: {
      extensionService: fakeExtensionService,
    },
    extension: {
      getSetupConfig: () => ({
        preloadPath: '/mock/preload.js',
        proxy: { host: '127.0.0.1', port: '8888' },
        ghMirrorHosts: ['https://m1.example', 'https://m2.example'],
        allowRuntimeMirrorUpdate,
      }),
      onLogOutput: (info) => {
        logsOut.push(info)
      },
    },
  })

  const ext = createExtensionModule(harness.adapter, {
    playerEvent: fakePlayerEvent as unknown as Parameters<typeof createExtensionModule>[1]['playerEvent'],
    musicListEvent: fakeMusicListEvent as unknown as Parameters<typeof createExtensionModule>[1]['musicListEvent'],
    commandEvent: fakeCommandEvent as unknown as Parameters<typeof createExtensionModule>[1]['commandEvent'],
    extensionEvent: fakeExtensionEvent as unknown as Parameters<typeof createExtensionModule>[1]['extensionEvent'],
    extensionState: fakeExtensionState as unknown as Parameters<typeof createExtensionModule>[1]['extensionState'],
    initExtensionModule: async () => {
      calls.push({ method: 'initExtensionModule', args: [] })
    },
    checkAndCreateDir: async (dir: string) => {
      calls.push({ method: 'checkAndCreateDir', args: [dir] })
      return undefined
    },
    readFile: async (filePath: string) => {
      assert.equal(filePath, '/mock/preload.js')
      return Buffer.from('// preload script')
    },
  })

  const cleanup = await ext.initExtension()
  t.after(cleanup)

  assert.equal(fakeExtensionState.extensionDir, '/mock/ext-data/extension')
  assert.deepEqual(calls.slice(0, 6).map((c) => c.method), [
    'checkAndCreateDir',
    'setExtensionState',
    'initExtensionModule',
    'loadLocalExtensions',
    'startExtensions',
    'extensionEvent.setup',
  ])
  const setupState = calls[1].args[0] as Record<string, unknown>
  assert.equal(setupState.clientType, 'web')
  assert.equal(setupState.locale, 'zh-cn')
  assert.equal(setupState['proxy.host'], '127.0.0.1')
  assert.equal(setupState['proxy.port'], '8888')
  assert.equal(setupState.preloadScript, '// preload script')
  assert.equal(setupState.onlineExtensionHost, 'https://ext.example.com')
  assert.equal(setupState.gHMirrorHosts, 'https://m1.example\nhttps://m2.example')
  assert.equal(setupState.enableDebug, false)

  calls.length = 0

  // Disallowed ghMirrorHosts update must NOT reach extensionService
  harness.emitConfigUpdated(
    ['extension.onlineExtensionHost', 'common.enableDebug', 'extension.ghMirrorHosts'],
    {
      'extension.onlineExtensionHost': 'https://new-ext.example.com',
      'common.enableDebug': true,
      'extension.ghMirrorHosts': 'https://blocked.example',
    } as Partial<Koda.AppSetting>
  )
  harness.emitLocaleChanged('en-us')
  harness.emitProxyChanged({ host: '127.0.0.1', port: '7890' })
  fakePlayerEvent.emit('playerEvent', { action: 'play' })
  fakePlayerEvent.emit('playListAction', { action: 'unplayedAll' })
  fakePlayerEvent.emit('playHistoryListAction', { action: 'setList', data: [] })
  fakeMusicListEvent.emit('listAction', { action: 'list_remove', data: ['l1'] })
  fakeExtensionEvent.emit('extensionEvent', {
    action: 'logOutput',
    data: { id: 'ext-1', type: 'info', message: 'hello' },
  })
  assert.ok(registeredCommandHandler)
  assert.equal(await registeredCommandHandler('ext.demo.run', 'a', 1), 'cmd-result')

  assert.deepEqual(calls, [
    { method: 'updateOnlineExtensionListHost', args: ['https://new-ext.example.com'] },
    { method: 'updateEnableDebug', args: [true] },
    { method: 'updateLocale', args: ['en-us'] },
    { method: 'updateProxy', args: ['127.0.0.1', '7890'] },
    { method: 'playerEvent', args: [{ action: 'play' }] },
    { method: 'playListAction', args: [{ action: 'unplayedAll' }] },
    { method: 'playHistoryListAction', args: [{ action: 'setList', data: [] }] },
    { method: 'musicListAction', args: [{ action: 'list_remove', data: ['l1'] }] },
    { method: 'executeCommand', args: ['ext.demo.run', ['a', 1]] },
  ])
  assert.deepEqual(logsOut, [{ id: 'ext-1', type: 'info', message: 'hello' }])

  // Now enable allowRuntimeMirrorUpdate (Desktop behavior) -> ghMirrorHosts MUST forward
  calls.length = 0
  allowRuntimeMirrorUpdate = true
  harness.emitConfigUpdated(['extension.ghMirrorHosts'], {
    'extension.ghMirrorHosts': 'https://allowed.example',
  } as Partial<Koda.AppSetting>)
  assert.deepEqual(calls, [{ method: 'updateGHMirrorHosts', args: ['https://allowed.example'] }])

  // Management helpers & error message
  assert.equal(await ext.getExtensionErrorMessage(), 'boom')
  assert.deepEqual(await ext.getExtensionList(), [{ id: 'ext-1' }])
  assert.equal(await ext.getExtensionLastLogs('ext-1'), 'logs:ext-1')
  assert.equal(await ext.executeCommand('ext.direct', [42]), 'cmd-result')

  cleanup()
  assert.equal(unregistered, true)
})

test('createExtensionModule.restartExtensionHost delegates to host.extension.restartExtensionWorker with exposedFuncs and re-runs setupExtension', async () => {
  const sequence: string[] = []
  let capturedExposed: Koda.IPCExtension.MainIPCActions | undefined
  let capturedSetupState: Record<string, unknown> | undefined

  const fakePlayerEvent = Object.assign(new EventEmitter(), {
    playerAction: () => {},
    playListAction: async () => {},
    playHistoryListAction: async () => {},
  })
  const fakeExtensionEvent = Object.assign(new EventEmitter(), {
    setup: () => {
      sequence.push('extensionEvent.setup')
    },
    extensionEvent: () => {},
  })
  const fakeExtensionState = {
    extensionDir: '/desktop/ext',
    crashMessage: null,
    resources: { resources: {}, listProvider: [], commands: [] },
  }

  const harness = createMockHostAdapter({
    kind: 'desktop',
    setting: {
      'common.langId': 'en-us',
      'common.enableDebug': true,
      'extension.onlineExtensionHost': 'https://desktop-ext.example',
      'extension.ghMirrorHosts': 'https://desktop-mirror.example',
    } as Partial<Koda.AppSetting>,
    workers: {
      extensionService: {
        setExtensionState: async (state: Record<string, unknown>) => {
          sequence.push('setExtensionState')
          capturedSetupState = state
        },
        loadLocalExtensions: async () => {
          sequence.push('loadLocalExtensions')
        },
        startExtensions: async () => {
          sequence.push('startExtensions')
        },
      } as unknown as ExtensionServiceTypes,
    },
    extension: {
      getSetupConfig: () => ({
        preloadPath: '/desktop/extension-preload.js',
        proxy: { host: '', port: '' },
        allowRuntimeMirrorUpdate: true,
      }),
      restartExtensionWorker: async (exposedFuncs: unknown) => {
        sequence.push('restartExtensionWorker')
        capturedExposed = exposedFuncs as Koda.IPCExtension.MainIPCActions
      },
    },
  })

  const ext = createExtensionModule(harness.adapter, {
    playerEvent: fakePlayerEvent as unknown as Parameters<typeof createExtensionModule>[1]['playerEvent'],
    getPlayInfo: async () => ({ isCollect: true }) as unknown as Koda.IPCPlayer.PlayInfo,
    extensionEvent: fakeExtensionEvent as unknown as Parameters<typeof createExtensionModule>[1]['extensionEvent'],
    extensionState: fakeExtensionState as unknown as Parameters<typeof createExtensionModule>[1]['extensionState'],
    initExtensionModule: async () => {
      sequence.push('initExtensionModule')
    },
    readFile: async () => Buffer.from('// desktop preload'),
  })

  await ext.restartExtensionHost()

  assert.deepEqual(sequence, [
    'restartExtensionWorker',
    'setExtensionState',
    'initExtensionModule',
    'loadLocalExtensions',
    'startExtensions',
    'extensionEvent.setup',
  ])
  assert.ok(capturedExposed)
  assert.equal(typeof capturedExposed.showMessageBox, 'function')
  assert.equal(typeof capturedExposed.showInputBox, 'function')
  assert.equal(typeof capturedExposed.onExtensionEvent, 'function')
  assert.deepEqual(await capturedExposed.getPlayInfo(), { isCollect: true })
  assert.equal(capturedSetupState?.clientType, 'desktop')
  assert.equal(capturedSetupState?.gHMirrorHosts, 'https://desktop-mirror.example')
})

test('createExtensionExposeFuncs delegates UI dialogs, validates input proxy lifecycle, and handles icon paths', async () => {
  const uiCalls: Array<{ method: string; args: unknown[] }> = []
  let releasedCount = 0
  let shouldReject = false

  const harness = createMockHostAdapter({
    kind: 'web',
    extension: {
      createIconPublicPath: async (extDir, filePath) => `public://${extDir}/${filePath}`,
      removeIconPublicPath: async (filePath) => {
        uiCalls.push({ method: 'removeIconPublicPath', args: [filePath] })
      },
      ui: {
        showMessageBox: async () => 99,
        showInputBox: async () => 'fallback',
        showOpenBox: async () => ['fallback-open'],
        showSaveBox: async () => 'fallback-save',
        closeMessageBox: (key) => {
          uiCalls.push({ method: 'closeMessageBox', args: [key] })
        },
        showMessageBoxWithKey: async (key, extId, options) => {
          uiCalls.push({ method: 'showMessageBoxWithKey', args: [key, extId, options] })
          return 1
        },
        showInputBoxWithKey: async (key, extId, options, validateInput) => {
          uiCalls.push({ method: 'showInputBoxWithKey', args: [key, extId, options, typeof validateInput] })
          if (shouldReject) throw new Error('cancelled')
          const err = validateInput ? await validateInput('bad') : null
          return err ?? 'ok'
        },
        showOpenBoxWithKey: async (key, extId, options) => {
          uiCalls.push({ method: 'showOpenBoxWithKey', args: [key, extId, options] })
          return ['/a/b']
        },
        showSaveBoxWithKey: async (key, extId, options) => {
          uiCalls.push({ method: 'showSaveBoxWithKey', args: [key, extId, options] })
          return '/a/c'
        },
      },
    },
  })

  const fakePlayerEvent = {
    playerAction: () => {},
    playListAction: async () => {},
    playHistoryListAction: async () => {},
  }
  const exposed = createExtensionExposeFuncs(harness.adapter, {
    getPlayInfo: async () => ({ isCollect: false }) as unknown as Koda.IPCPlayer.PlayInfo,
    playerEvent: fakePlayerEvent,
    createProxyCallback: ((fn: (...args: unknown[]) => unknown) => {
      const wrapped = Object.assign((...args: unknown[]) => fn(...args), {
        releaseProxy: () => {
          releasedCount += 1
        },
      })
      return wrapped
    }) as typeof import('message2call').createProxyCallback,
  })

  assert.equal(await exposed.createExtensionIconPublicPath('/exts', 'icon.png'), 'public:///exts/icon.png')
  await exposed.removeExtensionIconPublicPath('icon.png')
  assert.equal(await exposed.showMessageBox('k1', 'ext-1', { title: 'Hi', modal: true }), 1)
  assert.equal(
    await exposed.showInputBox('k2', 'ext-1', { title: 'Name' }, async (v) => (v === 'bad' ? 'invalid' : null)),
    'invalid'
  )
  assert.equal(releasedCount, 1)

  shouldReject = true
  await assert.rejects(
    exposed.showInputBox('k3', 'ext-1', { title: 'Name' }, async () => null),
    /cancelled/
  )
  assert.equal(releasedCount, 2)

  assert.deepEqual(await exposed.showOpenBox('k4', 'ext-1', { title: 'Open' }), ['/a/b'])
  assert.equal(await exposed.showSaveBox('k5', 'ext-1', { title: 'Save' }), '/a/c')
  await exposed.closeMessageBox('k1')

  assert.deepEqual(uiCalls, [
    { method: 'removeIconPublicPath', args: ['icon.png'] },
    { method: 'showMessageBoxWithKey', args: ['k1', 'ext-1', { title: 'Hi', modal: true }] },
    { method: 'showInputBoxWithKey', args: ['k2', 'ext-1', { title: 'Name' }, 'function'] },
    { method: 'showInputBoxWithKey', args: ['k3', 'ext-1', { title: 'Name' }, 'function'] },
    { method: 'showOpenBoxWithKey', args: ['k4', 'ext-1', { title: 'Open' }] },
    { method: 'showSaveBoxWithKey', args: ['k5', 'ext-1', { title: 'Save' }] },
    { method: 'closeMessageBox', args: ['k1'] },
  ])

  // Desktop default icon path passthrough when createIconPublicPath / removeIconPublicPath omitted
  const desktopHarness = createMockHostAdapter({ kind: 'desktop' })
  const desktopExposed = createExtensionExposeFuncs(desktopHarness.adapter, {
    getPlayInfo: async () => ({ isCollect: false }) as unknown as Koda.IPCPlayer.PlayInfo,
    playerEvent: fakePlayerEvent,
  })
  assert.equal(await desktopExposed.createExtensionIconPublicPath('/exts', '/exts/a.png'), '/exts/a.png')
  await desktopExposed.removeExtensionIconPublicPath('/exts/a.png')
  assert.equal(await desktopExposed.showMessageBox('k-d', 'ext-d', { title: 'Fallback' }), 0)
  assert.equal(await desktopExposed.showInputBox('k-d2', 'ext-d', { title: 'Fallback' }, undefined), '')
  assert.deepEqual(await desktopExposed.showOpenBox('k-d3', 'ext-d', { title: 'Fallback' }), [])
  assert.equal(await desktopExposed.showSaveBox('k-d4', 'ext-d', { title: 'Fallback' }), '')
})

test('createExtensionExposeFuncs warns when falling back to unkeyed UI dialogs and stays silent when *WithKey is provided', async () => {
  const fakePlayerEvent = {
    playerAction: () => {},
    playListAction: async () => {},
    playHistoryListAction: async () => {},
  }

  // Fallback host omitting all *WithKey methods
  const fallbackHarness = createMockHostAdapter({ kind: 'desktop' })
  const fallbackExposed = createExtensionExposeFuncs(fallbackHarness.adapter, {
    getPlayInfo: async () => ({ isCollect: false }) as unknown as Koda.IPCPlayer.PlayInfo,
    playerEvent: fakePlayerEvent,
  })

  await fallbackExposed.showMessageBox('k-msg', 'ext-1', { title: 'Msg' })
  await fallbackExposed.showInputBox('k-in', 'ext-1', { title: 'Input' }, async () => 'err')
  await fallbackExposed.showInputBox('', 'ext-1', { title: 'Input no key' }, async () => 'err')
  await fallbackExposed.showOpenBox('k-open', 'ext-1', { title: 'Open' })
  await fallbackExposed.showSaveBox('k-save', 'ext-1', { title: 'Save' })
  // Empty key and no validateInput must NOT warn
  await fallbackExposed.showMessageBox('', 'ext-1', { title: 'No key' })

  const fallbackWarns = fallbackHarness.logs.filter((entry) => entry.level === 'warn')
  assert.equal(fallbackWarns.length, 5)
  assert.match(String(fallbackWarns[0].args[0]), /showMessageBoxWithKey/)
  assert.match(String(fallbackWarns[0].args[0]), /key/)
  assert.match(String(fallbackWarns[1].args[0]), /showInputBoxWithKey/)
  assert.match(String(fallbackWarns[1].args[0]), /key/)
  assert.match(String(fallbackWarns[1].args[0]), /validateInput/)
  assert.match(String(fallbackWarns[2].args[0]), /showInputBoxWithKey/)
  assert.match(String(fallbackWarns[2].args[0]), /validateInput/)
  assert.match(String(fallbackWarns[3].args[0]), /showOpenBoxWithKey/)
  assert.match(String(fallbackWarns[4].args[0]), /showSaveBoxWithKey/)

  // Keyed host implementing all *WithKey methods must NOT warn
  const keyedHarness = createMockHostAdapter({
    kind: 'web',
    extension: {
      ui: {
        showMessageBox: async () => 0,
        closeMessageBox: () => {},
        showInputBox: async () => '',
        showOpenBox: async () => [],
        showSaveBox: async () => '',
        showMessageBoxWithKey: async () => 1,
        showInputBoxWithKey: async () => 'ok',
        showOpenBoxWithKey: async () => ['/a'],
        showSaveBoxWithKey: async () => '/b',
      },
    },
  })
  const keyedExposed = createExtensionExposeFuncs(keyedHarness.adapter, {
    getPlayInfo: async () => ({ isCollect: false }) as unknown as Koda.IPCPlayer.PlayInfo,
    playerEvent: fakePlayerEvent,
    createProxyCallback: ((fn: (...args: unknown[]) => unknown) =>
      Object.assign((...args: unknown[]) => fn(...args), {
        releaseProxy: () => {},
      })) as typeof import('message2call').createProxyCallback,
  })

  await keyedExposed.showMessageBox('k-msg', 'ext-1', { title: 'Msg' })
  await keyedExposed.showInputBox('k-in', 'ext-1', { title: 'Input' }, async () => null)
  await keyedExposed.showOpenBox('k-open', 'ext-1', { title: 'Open' })
  await keyedExposed.showSaveBox('k-save', 'ext-1', { title: 'Save' })

  assert.equal(keyedHarness.logs.filter((entry) => entry.level === 'warn').length, 0)
})

test('createSharedHostModules composes all seven shared host modules', async () => {
  const harness = createMockHostAdapter({
    workers: {
      dbService: {
        getPlayList: async () => [],
        queryMetadataPlayListInfo: async () => ({ listId: LIST_IDS.DEFAULT, source: null }),
        queryMetadataPlayHistoryList: async () => [],
      } as unknown as DBServiceTypes,
      extensionService: {
        executeCommand: async (command: string, args: unknown[]) => ({ command, args }),
      } as unknown as ExtensionServiceTypes,
    },
  })

  const modules = createSharedHostModules(harness.adapter, {
    defaultHotKey: {
      local: { enable: true, keys: {} },
      global: { enable: false, keys: {} },
    },
    player: {
      getPlayInfo: async () => ({ index: 0, time: 0, maxTime: 0, historyIndex: -1, lastTrackId: null, isLinkedList: false }),
    },
  })

  assert.deepEqual(
    Object.keys(modules).sort(),
    ['command', 'extension', 'hotKeyData', 'music', 'musicList', 'player', 'resources']
  )

  const exposed = modules.extension.createExtensionExposeFuncs()
  const playInfo = await exposed.getPlayInfo()
  assert.equal(playInfo.listId, LIST_IDS.DEFAULT)
  assert.equal(playInfo.isCollect, false)
  assert.deepEqual(await modules.extension.executeCommand('ext.ping', [1]), {
    command: 'ext.ping',
    args: [1],
  })
})

test('createSharedHostModules and createSharedMainHandlers fail fast when host is missing', () => {
  const defaultHotKey = {
    local: { enable: true, keys: {} },
    global: { enable: false, keys: {} },
  }
  assert.throws(
    () => createSharedHostModules(undefined as unknown as Parameters<typeof createSharedHostModules>[0], { defaultHotKey }),
    /host adapter is required/
  )
  assert.throws(
    () =>
      createSharedMainHandlers(
        undefined as unknown as Parameters<typeof createSharedMainHandlers>[0],
        {} as Parameters<typeof createSharedMainHandlers>[1]
      ),
    /host adapter is required/
  )
})

test('player module handleMusicChanged awaits setPlayMusic and ignores stale concurrent track switches', async (t) => {
  const tracks = [
    createPlayMusicInfo('item-1', 'song-1'),
    createPlayMusicInfo('item-2', 'song-2'),
  ]
  let currentIndex = 0
  let playMusicInfoState: Koda.Player.PlayMusicInfo | null = null
  const collectStatuses: boolean[] = []

  let resolveFirstSetPlayMusic!: () => void
  const firstSetPlayMusicGate = new Promise<void>((resolve) => {
    resolveFirstSetPlayMusic = resolve
  })
  let setPlayMusicCalls = 0

  let resolveFirstCheckCollect!: (val: boolean) => void
  const firstCheckCollectGate = new Promise<boolean>((resolve) => {
    resolveFirstCheckCollect = resolve
  })

  const fakePlayerEmitter = new EventEmitter()
  const fakePlayerEvent = Object.assign(fakePlayerEmitter, {
    collectStatus(status: boolean) {
      collectStatuses.push(status)
      fakePlayerEmitter.emit('collectStatus', status)
    },
    async playListAction(action: Koda.IPCPlayer.PlayListAction) {
      fakePlayerEmitter.emit('playListAction', action)
    },
    async playHistoryListAction(action: Koda.IPCPlayer.PlayHistoryListAction) {
      fakePlayerEmitter.emit('playHistoryListAction', action)
    },
  })
  const fakeMusicListEvent = new EventEmitter()

  const harness = createMockHostAdapter({
    accountId: 'acct-race',
    setting: {
      'player.isSavePlayTime': false,
      'list.addMusicLocationType': 'top',
    } as Partial<Koda.AppSetting>,
    workers: {
      dbService: {
        getPlayList: async () => tracks,
        getListMusics: async () => [],
        checkListExistMusic: async (_listId: string, musicId: string) => {
          if (musicId === 'song-1') return firstCheckCollectGate
          return false
        },
        queryMetadataPlayListInfo: async () => ({ listId: LIST_IDS.DEFAULT, source: null }),
        queryMetadataPlayHistoryList: async () => [],
      } as unknown as DBServiceTypes,
    },
  })

  const player = createPlayerModule(harness.adapter, {
    initPlayerModule: () => {},
    getPlayInfo: async () => ({
      index: currentIndex,
      time: 0,
      maxTime: 180,
      historyIndex: -1,
      lastTrackId: null,
      isLinkedList: false,
    }),
    getPlayMusicInfo: () => playMusicInfoState,
    setPlayMusicInfo: (info) => {
      playMusicInfoState = info
    },
    setPlayMusic: async (index: number) => {
      setPlayMusicCalls++
      if (setPlayMusicCalls === 1) {
        await firstSetPlayMusicGate
        currentIndex = index
        return
      }
      currentIndex = index
    },
    setPlayInfo: async () => {},
    setPlayTime: async () => {},
    playerEvent: fakePlayerEvent as unknown as typeof player.playerEvent,
    musicListEvent: fakeMusicListEvent as unknown as NonNullable<Parameters<typeof createPlayerModule>[1]>['musicListEvent'],
    sendMusicListAction: async () => {},
  })

  const cleanup = await player.initPlayer()
  t.after(cleanup)

  const getPlayMusicInfoState = () => playMusicInfoState

  // Emit track switch #1 (slow setPlayMusic), then track switch #2 immediately
  fakePlayerEvent.emit('musicChanged', 0, -1, 'song-1')
  fakePlayerEvent.emit('musicChanged', 1, -1, 'song-2')
  await new Promise((resolve) => setTimeout(resolve, 10))

  // Switch #2 already completed cleanly with song-2
  assert.equal(getPlayMusicInfoState()?.musicInfo.id, 'song-2')
  assert.deepEqual(collectStatuses, [false])

  // Now release slow switch #1 and its slow checkCollect -> MUST be ignored as stale!
  resolveFirstSetPlayMusic()
  resolveFirstCheckCollect(true)
  await new Promise((resolve) => setTimeout(resolve, 15))

  assert.equal(getPlayMusicInfoState()?.musicInfo.id, 'song-2')
  assert.deepEqual(collectStatuses, [false])
})
