import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { hotKeyEvent } from '@koda/app/modules/hotkey'
import type { DBServiceTypes } from '@koda/app/modules/worker/utils'
import { DATA_KEYS, STORE_NAMES } from '@koda/common/constants'

import { createMockHostAdapter } from '../adapter/mockAdapter'
import {
  bindSharedServerPush,
  createExposeDesktopExtension,
  createExposeDiagnostics,
  createSharedMainHandlers,
} from '../handlers'
import type { SharedHostModules } from '../modules'

interface TestSession {
  id: string
  isMain?: boolean
}

const createStubServices = (overrides: Partial<SharedHostModules> = {}): SharedHostModules => {
  const playerEmitter = Object.assign(new EventEmitter(), {
    musicChanged: () => {},
    musicInfoUpdated: () => {},
    progress: () => {},
    playbackRate: () => {},
    status: () => {},
    statusText: () => {},
    lyricText: () => {},
    picUpdated: () => {},
    lyricUpdated: () => {},
    lyricOffsetUpdated: () => {},
    playInfoUpdated: () => {},
    playerEvent: () => {},
    playListAction: async () => {},
    playHistoryListAction: async () => {},
    collectStatus: () => {},
  })

  return {
    music: {
      getMusicUrl: async () => ({ url: 'https://example.com/a.mp3', quality: '320k', isFromCache: false }),
      getMusicPic: async () => ({ url: 'https://example.com/a.jpg', isFromCache: false }),
      getLyricInfo: async () => ({
        info: { name: '', singer: '', interval: '', lyric: '', tlyric: '', rlyric: '', awlrc: '' },
        isFromCache: false,
      }),
      getMusicUrlByExtSource: async () => ({ url: '', quality: '128k' as const, isFromCache: false }),
      getMusicPicByExtSource: async () => ({ url: '', isFromCache: false }),
      getLyricInfoByExtSource: async () => ({
        info: { name: '', singer: '', interval: '', lyric: '', tlyric: '', rlyric: '', awlrc: '' },
        isFromCache: false,
      }),
      getCachedLyricInfo: async () => null,
      saveLyricInfo: async () => {},
      buildLyricInfo: async (info) => info,
    },
    player: {
      initPlayer: async () => () => {},
      getPlayInfo: async () => ({
        info: { time: 0, maxTime: 0, index: -1, historyIndex: -1, lastTrackId: null, isLinkedList: false },
        list: [],
        listId: null,
        source: 'local' as Koda.Player.SourceType,
        historyList: [],
        isCollect: false,
      }),
      getPlayerMusic: async () => null,
      checkCollect: async () => false,
      collectMusic: async () => {},
      uncollectMusic: async () => {},
      playerEvent: playerEmitter as unknown as SharedHostModules['player']['playerEvent'],
    },
    musicList: {
      initMusicList: async () => () => {},
      getListsCover: async () => ({}),
    },
    resources: {
      initResources: async () => {},
    },
    command: {
      initCommand: async () => () => {},
      executeCommand: async () => undefined,
    },
    hotKeyData: {
      getHotKeyConfig: async () => ({
        local: { enable: true, keys: {} },
        global: { enable: false, keys: {} },
      }),
      saveHotKeyConfig: () => {},
    },
    extension: {
      initExtension: async () => () => {},
      createExtensionExposeFuncs: () => ({}) as ReturnType<SharedHostModules['extension']['createExtensionExposeFuncs']>,
      restartExtensionHost: async () => {},
      loadLocalExtensions: async () => {},
      startExtensions: async () => {},
      downloadAndParseExtension: async () => ({}) as Koda.Extension.Extension,
      installExtension: async (ext) => ext,
      updateExtension: async (ext) => ext,
      startExtension: async () => {},
      enableExtension: async () => {},
      disableExtension: async () => {},
      restartExtension: async () => {},
      uninstallExtension: async () => {},
      getExtensionList: async () => [],
      getExtensionErrorMessage: async () => null,
      getOnlineExtensionList: async () => ({ list: [], total: 0, page: 1, limit: 20 }),
      getOnlineExtensionDetail: async () => null,
      getOnlineCategories: async () => [],
      getOnlineTags: async () => [],
      getResourceList: async () => ({ resources: {}, listProvider: [], commands: [] }) as Koda.Extension.ResourceList,
      getNewVersionInfo: async () => ({}),
      getExtensionLastLogs: async () => [],
      clearExtensionLogs: async () => {},
      getAllExtensionSettings: async () => [],
      getExtensionConfigValues: async () => ({}),
      updateExtensionSettings: async () => {},
      executeCommand: async () => undefined,
    },
    ...overrides,
  }
}

test('getSourceDiagnostics enforces host.transport.assertMainSession and rejects Forbidden sessions', async () => {
  const harness = createMockHostAdapter<TestSession>({
    assertMainSession(session) {
      if (!session.isMain) throw new Error('Forbidden')
    },
  })
  const handlers = createSharedMainHandlers(harness.adapter, createStubServices())
  const direct = createExposeDiagnostics(harness.adapter)

  await assert.rejects(handlers.getSourceDiagnostics({ id: 'guest', isMain: false }), /Forbidden/)
  await assert.rejects(direct.getSourceDiagnostics({ id: 'guest', isMain: false }), /Forbidden/)

  const snap = await handlers.getSourceDiagnostics({ id: 'main', isMain: true })
  assert.equal(typeof snap.cache.requests, 'number')
  const directSnap = await direct.getSourceDiagnostics({ id: 'main', isMain: true })
  assert.equal(typeof directSnap.cache.requests, 'number')
})

test('Drift #2: clearMusicUrl invokes clearPreparedAudio and broadcasts typed cacheUpdated on default channel to all clients', async () => {
  let dbUrlCleared = 0
  let dbLyricCleared = 0
  let preparedCleared = 0
  const cacheUpdates: Koda.IPCCommon.CacheUpdateKind[] = []

  const harness = createMockHostAdapter<TestSession>({
    workers: {
      dbService: {
        musicUrlClear: async () => {
          dbUrlCleared += 1
        },
        rawLyricClear: async () => {
          dbLyricCleared += 1
        },
      } as unknown as DBServiceTypes,
    },
    client: {
      cacheUpdated: async (kind) => {
        cacheUpdates.push(kind)
      },
    },
  })

  const handlers = createSharedMainHandlers(harness.adapter, createStubServices(), {
    music: {
      clearPreparedAudio: () => {
        preparedCleared += 1
      },
    },
  })

  await handlers.clearMusicUrl({ id: 'main' })
  assert.equal(dbUrlCleared, 1)
  assert.equal(preparedCleared, 1)
  assert.deepEqual(harness.records.allBroadcasts, [{ channel: 'default' }])
  assert.deepEqual(cacheUpdates, ['musicUrl'])

  await handlers.clearMusicLyric({ id: 'main' })
  assert.equal(dbLyricCleared, 1)
  assert.equal(harness.records.allBroadcasts.length, 2)
  assert.deepEqual(cacheUpdates, ['musicUrl', 'lyric'])
})

test('music.getMusicUrl binds preparationSession to transport session lifecycle and forwards typed audioResolveStage', async () => {
  let capturedSessionKey: object | undefined
  let capturedOnClose: ((release: () => void) => void) | undefined
  let released = false
  const stages: Array<{ traceId: string; stage: Koda.IPCMusic.AudioResolveStage }> = []
  const harness = createMockHostAdapter<TestSession>({
    client: {
      audioResolveStage: async (traceId, stage) => {
        stages.push({ traceId, stage })
      },
    },
  })
  const session: TestSession = { id: 'tab-1' }

  const handlers = createSharedMainHandlers(harness.adapter, createStubServices(), {
    music: {
      preparationSession: (key, onClose) => {
        capturedSessionKey = key
        capturedOnClose = onClose
        onClose(() => {
          released = true
        })
        return 'prep-scope-1'
      },
      sessionMusicUrl: async (scope, info, _fallback, onStage) => {
        assert.equal(scope, 'prep-scope-1')
        onStage?.('buffering')
        return { url: 'https://example.com/ready.mp3', quality: '320k', isFromCache: true, traceId: info.traceId }
      },
    },
  })

  const musicInfo = { id: 's1', name: 'Song 1', singer: 'A', source: 'kw', interval: '01:00', meta: {} } as unknown as Koda.Music.MusicInfo
  const withTrace = await handlers.getMusicUrl(session, { musicInfo, traceId: 'trace-7' })
  assert.equal(withTrace.traceId, 'trace-7')
  assert.equal(capturedSessionKey, harness.adapter.transport.getSessionKey(session))
  assert.ok(capturedOnClose)
  assert.deepEqual(stages, [{ traceId: 'trace-7', stage: 'buffering' }])
  assert.equal(harness.records.sessionSends.length, 1)
  assert.equal(harness.records.sessionSends[0].session, session)

  await handlers.getMusicUrl(session, { musicInfo })
  assert.equal(stages.length, 1)

  harness.triggerSessionClose(session)
  assert.equal(released, true)
})

test('Drift #4: download handlers await waitForDownloadModuleReady before calling manager methods', async () => {
  let resolveReady!: (manager: Record<string, (...args: unknown[]) => unknown>) => void
  const calls: Array<{ method: string; args: unknown[] }> = []

  const readyPromise = new Promise<Record<string, (...args: unknown[]) => unknown>>((resolve) => {
    resolveReady = resolve
  })

  const record = (method: string, result: unknown = undefined) => (...args: unknown[]) => {
    calls.push({ method, args })
    return result
  }

  const fakeManager = {
    enqueueTracks: record('enqueueTracks'),
    enqueueCollection: record('enqueueCollection'),
    upgradeCollectionQuality: record('upgradeCollectionQuality'),
    retryCollectionFailed: record('retryCollectionFailed'),
    getOverview: record('getOverview', { collections: [], singleTracks: [], tasks: [] }),
    getCollectionTracks: record('getCollectionTracks', []),
    pauseTask: record('pauseTask'),
    resumeTask: record('resumeTask'),
    retryTask: record('retryTask'),
    cancelTask: record('cancelTask'),
    removeSingleTracks: record('removeSingleTracks'),
    removeCollection: record('removeCollection'),
    detachTrackFromCollection: record('detachTrackFromCollection'),
  }

  const harness = createMockHostAdapter<TestSession>({ accountId: 'acct-dl' })
  const handlers = createSharedMainHandlers(harness.adapter, createStubServices(), {
    download: {
      getDownloadManager: () => readyPromise as never,
    },
  })

  const session: TestSession = { id: 'main' }
  let settled = false
  const overviewPromise = handlers.downloadGetOverview(session).then((res) => {
    settled = true
    return res
  })

  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false)
  assert.equal(calls.length, 0)

  resolveReady(fakeManager)
  const overview = await overviewPromise
  assert.equal(settled, true)
  assert.deepEqual(overview, { collections: [], singleTracks: [], tasks: [] })

  await handlers.downloadEnqueueTracks(session, { tracks: [] } as never)
  await handlers.downloadEnqueueCollection(session, { collectionId: 'c1' } as never)
  await handlers.downloadUpgradeCollectionQuality(session, 'c1', 'flac')
  await handlers.downloadRetryCollectionFailed(session, 'c1')
  await handlers.downloadGetCollectionTracks(session, 'c1')
  await handlers.downloadPauseTask(session, 't1')
  await handlers.downloadResumeTask(session, 't2')
  await handlers.downloadRetryTask(session, 't3')
  await handlers.downloadCancelTask(session, 'all')
  await handlers.downloadRemoveSingleTracks(session, ['k1'])
  await handlers.downloadRemoveCollection(session, 'c1')
  await handlers.downloadDetachTrackFromCollection(session, 'c1', 'k1')

  assert.deepEqual(calls.map((c) => c.method), [
    'getOverview',
    'enqueueTracks',
    'enqueueCollection',
    'upgradeCollectionQuality',
    'retryCollectionFailed',
    'getCollectionTracks',
    'pauseTask',
    'resumeTask',
    'retryTask',
    'cancelTask',
    'removeSingleTracks',
    'removeCollection',
    'detachTrackFromCollection',
  ])
  for (const call of calls) {
    assert.equal(call.args[0], 'acct-dl')
  }
})

test('Drift #5: executeCommand spreads args array into command.executeCommand(name, ...args)', async () => {
  let captured: unknown[] = []
  const harness = createMockHostAdapter<TestSession>()
  const services = createStubServices({
    command: {
      initCommand: async () => () => {},
      executeCommand: async (...args) => {
        captured = args
        return 'ok'
      },
    },
  })

  const handlers = createSharedMainHandlers(harness.adapter, services)
  const result = await handlers.executeCommand({ id: 'main' }, 'myCmd', ['a', 2])

  assert.equal(result, 'ok')
  assert.deepEqual(captured, ['myCmd', 'a', 2])
})

test('cache handlers merge optional host.cacheExtras, setSetting delegates to updateSetting, and inited calls onSessionInited', async () => {
  let extraCleared = 0
  let baseCleared = 0
  let deleteResult = false
  const commands: Array<{ commandName: string; args: unknown[] }> = []
  const cacheUpdates: Koda.IPCCommon.CacheUpdateKind[] = []
  let settingArg: Partial<Koda.AppSetting> | undefined

  const harness = createMockHostAdapter<TestSession>({
    setting: { 'common.langId': 'zh-cn' } as Partial<Koda.AppSetting>,
    updateSettingFilter: (partial) => {
      settingArg = partial
      return { ...partial }
    },
    client: {
      cacheUpdated: async (kind) => {
        cacheUpdates.push(kind)
      },
    },
    cacheExtras: {
      getExtraCacheSize: async () => 1024,
      clearExtraCache: async () => {
        extraCleared += 1
      },
    },
  })

  const handlers = createSharedMainHandlers(harness.adapter, createStubServices(), {
    app: {
      cache: {
        getCacheSize: async () => 2048,
        getResourceCacheDetail: async () =>
          ({ totalSize: 500, legacySize: 100, items: [] }) as unknown as Koda.ResourceCacheDetail,
        deleteResourceCacheItem: async () => deleteResult,
        clearCache: async () => {
          baseCleared += 1
        },
      },
    },
  })

  const session: TestSession = { id: 'main' }
  assert.equal(await handlers.getCacheSize(session), 3072)

  const detail = await handlers.getResourceCacheDetail(session)
  assert.equal(detail.totalSize, 1524)
  assert.equal(detail.legacySize, 1124)

  // When delete returns false, no cacheUpdated broadcast
  assert.equal(await handlers.deleteResourceCacheItem(session, 'missing'), false)
  assert.equal(cacheUpdates.length, 0)

  // When delete returns true, broadcasts typed cacheUpdated('resource')
  deleteResult = true
  assert.equal(await handlers.deleteResourceCacheItem(session, 'item-1'), true)
  assert.deepEqual(cacheUpdates, ['resource'])

  await handlers.clearCache(session)
  assert.equal(extraCleared, 1)
  assert.equal(baseCleared, 1)
  assert.deepEqual(cacheUpdates, ['resource', 'resource'])

  await handlers.setSetting(session, { 'common.langId': 'en-us' } as Partial<Koda.AppSetting>)
  assert.deepEqual(settingArg, { 'common.langId': 'en-us' })
  assert.equal((await handlers.getSetting(session))['common.langId'], 'en-us')

  await handlers.inited(session)
  assert.deepEqual(harness.records.sessionInited, [session])
})

test('data, soundEffect, list, hotkey, player, and extension handlers delegate to host and services', async () => {
  const events: string[] = []
  const harness = createMockHostAdapter<TestSession>({
    accountId: 'acct-1',
    appInfo: {
      machineId: 'm-1',
      proxyServerHost: 'http://127.0.0.1:1234',
      version: {
        version: '2.3.4',
        commit: 'abc',
        commitDate: 1,
        newVersion: null,
        isUnknown: false,
        isLatest: true,
        reCheck: false,
        status: 'idle',
        ignoreVersion: null,
        progress: null,
      },
    },
  })

  const services = createStubServices({
    musicList: {
      initMusicList: async () => () => {},
      getListsCover: async (ids) => ({ [ids[0]]: 'https://example.com/cover.png' }),
    },
    player: {
      ...createStubServices().player,
      playerEvent: Object.assign(new EventEmitter(), {
        statusText: (text: string) => events.push(`statusText:${text}`),
        playerEvent: (ev: { action: string }) => events.push(`playerEvent:${ev.action}`),
        playListAction: async (action: { action: string }) => {
          events.push(`playListAction:${action.action}`)
        },
        playHistoryListAction: async (action: { action: string }) => {
          events.push(`playHistoryListAction:${action.action}`)
        },
      }) as unknown as SharedHostModules['player']['playerEvent'],
    },
  })

  const customHotkeyActions: unknown[] = []
  const handlers = createSharedMainHandlers(harness.adapter, services, {
    hotkey: {
      handleHotkeyConfigAction: async (action) => {
        customHotkeyActions.push(action)
      },
    },
  })
  const session: TestSession = { id: 'main' }

  assert.deepEqual(await handlers.getAppInfo(session), {
    machineId: 'm-1',
    proxyServerHost: 'http://127.0.0.1:1234',
  })
  assert.equal((await handlers.getCurrentVersionInfo(session)).version, '2.3.4')

  await handlers.saveLastStartInfo(session)
  const lastStart = harness.getStoreData(STORE_NAMES.DATA, 'acct-1')[DATA_KEYS.lastStartInfo] as Koda.LastStartInfo
  assert.equal(lastStart.version, '2.3.4')

  await handlers.saveListPrevSelectId(session, 'love')
  assert.equal(await handlers.getListPrevSelectId(session), 'love')

  await handlers.saveSearchHistoryList(session, ['jay'])
  assert.deepEqual(await handlers.getSearchHistoryList(session), ['jay'])

  assert.deepEqual(await handlers.getUserSoundEffectEQPresetList(session), [])
  await handlers.saveUserSoundEffectEQPresetList(session, [{ id: 'eq1' } as never])
  assert.deepEqual(await handlers.getUserSoundEffectEQPresetList(session), [{ id: 'eq1' }])

  assert.equal(await handlers.getListCover(session, 'list-1'), 'https://example.com/cover.png')

  await handlers.playerEvent(session, { action: 'statusText', data: 'buffering' })
  await handlers.playListAction(session, { action: 'unplayedAll' })
  await handlers.playHistoryListAction(session, { action: 'setList', data: [] })
  assert.deepEqual(events, [
    'statusText:buffering',
    'playerEvent:statusText',
    'playListAction:unplayedAll',
    'playHistoryListAction:setList',
  ])
  assert.deepEqual(harness.logs, [{ level: 'info', args: ['[player.status]', 'buffering'] }])

  const hkAction: Koda.HotKey.HotKeyActions = { action: 'tempDisable', data: true }
  await handlers.hotkeyConfigAction(session, hkAction)
  assert.deepEqual(customHotkeyActions, [hkAction])
})

test('default hotkeyConfigAction persists config/enable changes and emits hotKeyEvent', async (t) => {
  const saved: Koda.HotKey.HotKeyConfigAll[] = []
  const emitted: Array<{ event: string; data: unknown }> = []
  const currentConfig: Koda.HotKey.HotKeyConfigAll = {
    local: { enable: true, keys: {} },
    global: { enable: false, keys: {} },
  }

  const onConfig = (data: unknown) => emitted.push({ event: 'config_updated', data })
  const onEnable = (data: unknown) => emitted.push({ event: 'enable_changed', data })
  hotKeyEvent.on('config_updated', onConfig)
  hotKeyEvent.on('enable_changed', onEnable)
  t.after(() => {
    hotKeyEvent.off('config_updated', onConfig)
    hotKeyEvent.off('enable_changed', onEnable)
  })

  const harness = createMockHostAdapter<TestSession>()
  const handlers = createSharedMainHandlers(
    harness.adapter,
    createStubServices({
      hotKeyData: {
        getHotKeyConfig: async () => currentConfig,
        saveHotKeyConfig: (cfg) => {
          saved.push(cfg)
        },
      },
    })
  )

  await handlers.hotkeyConfigAction({ id: 'main' }, { action: 'config', data: { type: 'local', config: { f1: 'play' } } })
  await handlers.hotkeyConfigAction({ id: 'main' }, { action: 'enable', data: { type: 'global', enable: true } })
  await new Promise((resolve) => setImmediate(resolve))

  assert.equal(saved.length, 2)
  assert.deepEqual(currentConfig.local.keys, { f1: 'play' })
  assert.equal(currentConfig.global.enable, true)
  assert.deepEqual(emitted, [
    { event: 'config_updated', data: { type: 'local', config: { f1: 'play' } } },
    { event: 'enable_changed', data: { type: 'global', enable: true } },
  ])
})

test('createSharedMainHandlers exposes all 101 CoreRpc shared IPC methods across 13 domains (excluding desktop-only extension management)', () => {
  const harness = createMockHostAdapter<TestSession>()
  const handlers = createSharedMainHandlers(harness.adapter, createStubServices())
  const keys = Object.keys(handlers).sort()
  const expected = [
    // app (13)
    'clearAppLog',
    'clearCache',
    'deleteResourceCacheItem',
    'executeCommand',
    'getAppInfo',
    'getAppLogs',
    'getCacheSize',
    'getCurrentVersionInfo',
    'getResourceCacheDetail',
    'getSetting',
    'inited',
    'sendLyricWindowSnapshot',
    'setSetting',
    // data (6)
    'getLastStartInfo',
    'getListPrevSelectId',
    'getSearchHistoryList',
    'saveLastStartInfo',
    'saveListPrevSelectId',
    'saveSearchHistoryList',
    // diagnostics (1)
    'getSourceDiagnostics',
    // dislike (2)
    'dislikeAction',
    'getDislikeInfo',
    // download (13)
    'downloadCancelTask',
    'downloadDetachTrackFromCollection',
    'downloadEnqueueCollection',
    'downloadEnqueueTracks',
    'downloadGetCollectionTracks',
    'downloadGetOverview',
    'downloadPauseTask',
    'downloadRemoveCollection',
    'downloadRemoveSingleTracks',
    'downloadResumeTask',
    'downloadRetryCollectionFailed',
    'downloadRetryTask',
    'downloadUpgradeCollectionQuality',
    // extension core read-only (12)
    'clearExtensionLogs',
    'getAllExtensionSettings',
    'getExtensionConfigValues',
    'getExtensionErrorMessage',
    'getExtensionLastLogs',
    'getExtensionList',
    'getNewVersionInfo',
    'getOnlineCategories',
    'getOnlineExtensionDetail',
    'getOnlineExtensionList',
    'getOnlineTags',
    'getResourceList',
    // hotkey (2)
    'getHotKey',
    'hotkeyConfigAction',
    // list (9)
    'checkListExistMusic',
    'getAllUserLists',
    'getListCover',
    'getListMusics',
    'getListScrollPosition',
    'getMusicExistListIds',
    'listAction',
    'saveListScrollPosition',
    'syncUserList',
    // music (12)
    'clearMusicLyric',
    'clearMusicUrl',
    'getAudioPreparation',
    'getAudioPreparedUrl',
    'getMusicLyric',
    'getMusicLyricCount',
    'getMusicPic',
    'getMusicUrl',
    'getMusicUrlCount',
    'removeMusicLyric',
    'setAudioPrefetch',
    'setMusicLyric',
    // player (10)
    'getMonthlyReport',
    'getPlayInfo',
    'playHistoryListAction',
    'playListAction',
    'playerEvent',
    'recordPlayStat',
    'roamFeedback',
    'roamGetProfile',
    'roamNextBatch',
    'roamStart',
    // resource (16)
    'findMusic',
    'hotSearch',
    'lyricDetail',
    'lyricSearch',
    'musicComment',
    'musicPicSearch',
    'musicSearch',
    'songlist',
    'songlistDetail',
    'songlistSearch',
    'songlistSorts',
    'songlistTags',
    'tipSearch',
    'topSongs',
    'topSongsDate',
    'topSongsDetail',
    // soundEffect (4)
    'getUserSoundEffectConvolutionPresetList',
    'getUserSoundEffectEQPresetList',
    'saveUserSoundEffectConvolutionPresetList',
    'saveUserSoundEffectEQPresetList',
    // theme (1)
    'getThemeSetting',
  ].sort()

  assert.equal(expected.length, 101)
  assert.deepEqual(keys, expected)
})

test('bindSharedServerPush routes all 11 events to exact scope/channel, drops unscoped pushes, is idempotent per host, and disposes cleanly', async () => {
  const delivered: Array<{ scope: string; method: string; args: unknown[] }> = []

  const makeClient = (scope: string) => ({
    playListAction: async (action: unknown) => {
      delivered.push({ scope, method: 'playListAction', args: [action] })
    },
    playHistoryListAction: async (action: unknown) => {
      delivered.push({ scope, method: 'playHistoryListAction', args: [action] })
    },
    listAction: async (action: unknown) => {
      delivered.push({ scope, method: 'listAction', args: [action] })
    },
    dislikeAction: async (action: unknown) => {
      delivered.push({ scope, method: 'dislikeAction', args: [action] })
    },
    settingChanged: async (keys: unknown, setting: unknown) => {
      delivered.push({ scope, method: 'settingChanged', args: [keys, setting] })
    },
    hotKeyConfigUpdated: async (config: unknown) => {
      delivered.push({ scope, method: 'hotKeyConfigUpdated', args: [config] })
    },
    hotKeyEnabled: async (config: unknown) => {
      delivered.push({ scope, method: 'hotKeyEnabled', args: [config] })
    },
    playerAction: async (action: unknown) => {
      delivered.push({ scope, method: 'playerAction', args: [action] })
    },
    downloadEvent: async (event: unknown) => {
      delivered.push({ scope, method: 'downloadEvent', args: [event] })
    },
    extensionEvent: async (event: unknown) => {
      delivered.push({ scope, method: 'extensionEvent', args: [event] })
    },
    appLog: async (type: unknown, log: unknown) => {
      delivered.push({ scope, method: 'appLog', args: [type, log] })
    },
  })

  const harness = createMockHostAdapter<TestSession>({
    accountId: null,
    client: makeClient('delivered'),
  })

  const playListEmitter = new EventEmitter()
  const playHistoryEmitter = new EventEmitter()
  const musicListEmitter = new EventEmitter()
  const dislikeEmitter = new EventEmitter()
  const downloadEmitter = new EventEmitter()
  const hotKeyEmitter = new EventEmitter()
  const playerEmitter = new EventEmitter()
  const extensionEmitter = new EventEmitter()
  const appLogEmitter = new EventEmitter()

  const deps = {
    onPlayListAction: (cb: (a: Koda.IPCPlayer.PlayListAction) => Promise<void>) => {
      playListEmitter.on('event', cb)
      return () => {
        playListEmitter.off('event', cb)
      }
    },
    onPlayHistoryListAction: (cb: (a: Koda.IPCPlayer.PlayHistoryListAction) => Promise<void>) => {
      playHistoryEmitter.on('event', cb)
      return () => {
        playHistoryEmitter.off('event', cb)
      }
    },
    onMusicListAction: (cb: (a: Koda.IPCList.ActionList) => Promise<void>) => {
      musicListEmitter.on('event', cb)
      return () => {
        musicListEmitter.off('event', cb)
      }
    },
    onDislikeAction: (cb: (a: Koda.IPCDislikeList.ActionList) => void | Promise<void>) => {
      dislikeEmitter.on('event', cb)
      return () => {
        dislikeEmitter.off('event', cb)
      }
    },
    onDownloadEvent: (cb: (scope: string | null, event: Koda.DownloadV2.DownloadEvent) => void) => {
      downloadEmitter.on('event', cb)
      return () => {
        downloadEmitter.off('event', cb)
      }
    },
    hotKeyEvent: hotKeyEmitter,
    playerEvent: playerEmitter,
    extensionEvent: extensionEmitter,
    appLogEvent: appLogEmitter,
  }

  // Bind twice -> must be idempotent per host instance
  const dispose1 = bindSharedServerPush(harness.adapter, deps as never)
  const dispose2 = bindSharedServerPush(harness.adapter, deps as never)
  assert.equal(typeof dispose1, 'function')
  assert.equal(typeof dispose2, 'function')

  // Unscoped account pushes must be dropped
  harness.setAccountId(null)
  playListEmitter.emit('event', { action: 'unplayedAll' })
  playHistoryEmitter.emit('event', { action: 'setList', data: [] })
  musicListEmitter.emit('event', { action: 'list_remove', data: ['l1'] })
  dislikeEmitter.emit('event', { action: 'dislike_music_clear' })
  harness.emitConfigUpdated(['common.langId'], { 'common.langId': 'en-us' })
  hotKeyEmitter.emit('config_updated', { type: 'local', config: {} })
  hotKeyEmitter.emit('enable_changed', { type: 'local', enable: true })
  playerEmitter.emit('collectStatus', true)
  downloadEmitter.emit('event', null, { collections: [], singleTracks: [], tasks: [] })

  assert.equal(delivered.length, 0)
  assert.equal(harness.records.accountBroadcasts.length, 0)
  assert.equal(harness.records.scopeBroadcasts.length, 0)

  // Global pushes deliver even when accountId is null
  extensionEmitter.emit('extensionEvent', { action: 'started' })
  appLogEmitter.emit('logOutput', 'App', 'hello')
  assert.deepEqual(harness.records.allBroadcasts, [{ channel: 'extension_q' }, { channel: 'default' }])
  assert.deepEqual(delivered, [
    { scope: 'delivered', method: 'extensionEvent', args: [{ action: 'started' }] },
    { scope: 'delivered', method: 'appLog', args: ['App', 'hello'] },
  ])

  // Scoped pushes deliver ONCE each on exact channels
  delivered.length = 0
  harness.records.allBroadcasts.length = 0
  harness.setAccountId('acct-1')

  playListEmitter.emit('event', { action: 'unplayedAll' })
  playHistoryEmitter.emit('event', { action: 'setList', data: [] })
  musicListEmitter.emit('event', { action: 'list_remove', data: ['l1'] })
  dislikeEmitter.emit('event', { action: 'dislike_music_clear' })
  harness.emitConfigUpdated(['common.langId'], { 'common.langId': 'en-us' })
  hotKeyEmitter.emit('config_updated', { type: 'local', config: {} })
  hotKeyEmitter.emit('enable_changed', { type: 'local', enable: true })
  playerEmitter.emit('collectStatus', true)
  downloadEmitter.emit('event', 'acct-1', { collections: [], singleTracks: [], tasks: [] })

  assert.deepEqual(harness.records.accountBroadcasts, [
    { accountId: 'acct-1', channel: 'player' },
    { accountId: 'acct-1', channel: 'player' },
    { accountId: 'acct-1', channel: 'list' },
    { accountId: 'acct-1', channel: 'dislike' },
    { accountId: 'acct-1', channel: 'default' },
    { accountId: 'acct-1', channel: 'default' },
    { accountId: 'acct-1', channel: 'default' },
    { accountId: 'acct-1', channel: 'player' },
  ])
  assert.deepEqual(harness.records.scopeBroadcasts, [{ accountScope: 'acct-1', channel: 'download' }])
  assert.deepEqual(
    delivered.map((d) => d.method),
    [
      'playListAction',
      'playHistoryListAction',
      'listAction',
      'dislikeAction',
      'settingChanged',
      'hotKeyConfigUpdated',
      'hotKeyEnabled',
      'playerAction',
      'downloadEvent',
    ]
  )
  assert.deepEqual(delivered[7].args, [{ action: 'collectStatus', data: true }])

  // Second disposer (from no-op duplicate bind) must not tear down the active binding
  dispose2()
  delivered.length = 0
  extensionEmitter.emit('extensionEvent', { action: 'loadListEnd' })
  assert.equal(delivered.length, 1)

  // Real disposer unsubscribes all listeners and permits clean re-bind
  dispose1()
  delivered.length = 0
  playListEmitter.emit('event', { action: 'unplayedAll' })
  playHistoryEmitter.emit('event', { action: 'setList', data: [] })
  musicListEmitter.emit('event', { action: 'list_remove', data: ['l1'] })
  dislikeEmitter.emit('event', { action: 'dislike_music_clear' })
  harness.emitConfigUpdated(['common.langId'], { 'common.langId': 'zh-cn' })
  hotKeyEmitter.emit('config_updated', { type: 'local', config: {} })
  hotKeyEmitter.emit('enable_changed', { type: 'local', enable: false })
  playerEmitter.emit('collectStatus', false)
  downloadEmitter.emit('event', 'acct-1', { collections: [], singleTracks: [], tasks: [] })
  extensionEmitter.emit('extensionEvent', { action: 'loadListStart' })
  appLogEmitter.emit('logOutput', 'App', 'after-dispose')
  assert.equal(delivered.length, 0)

  const dispose3 = bindSharedServerPush(harness.adapter, deps as never)
  extensionEmitter.emit('extensionEvent', { action: 'started' })
  assert.equal(delivered.length, 1)
  dispose3()
})

test('sendLyricWindowSnapshot validates rev and relays typed LyricWindowSnapshot through host.transport', async () => {
  const harness = createMockHostAdapter<TestSession>()
  const handlers = createSharedMainHandlers(harness.adapter, createStubServices())

  // Invalid snapshot (missing/non-finite rev) is rejected
  await assert.rejects(
    handlers.sendLyricWindowSnapshot({ id: 'main' }, { rev: Number.NaN } as never),
    /Invalid LyricWindowSnapshot/
  )
  assert.equal(harness.records.lyricSnapshots.length, 0)

  const snapshot: Koda.DesktopLyric.LyricWindowSnapshot = {
    rev: 7,
    trackSummary: {
      id: 'wy:186016',
      name: '晴天',
      singer: '周杰伦',
      albumName: '叶惠美',
      durationMs: 269_000,
      coverUrl: 'https://p1.music.126.net/cover.jpg',
    },
    lyric: {
      lyric: '[00:00.00]晴天',
      tlyric: null,
      rlyric: null,
      awlyric: null,
    },
    playbackStatus: 'playing',
    anchorTimeMs: 12_340,
    updatedAtMs: 1_700_000_000_000,
    playbackRate: 1,
    offsetMs: 0,
  }

  await handlers.sendLyricWindowSnapshot({ id: 'main' }, snapshot)
  assert.equal(harness.records.lyricSnapshots.length, 1)
  assert.deepEqual(harness.records.lyricSnapshots[0], {
    session: { id: 'main' },
    snapshot,
  })
})

test('createExposeDesktopExtension isolates desktop-only extension management from CoreRpc', () => {
  const harness = createMockHostAdapter<TestSession>()
  const core = createSharedMainHandlers(harness.adapter, createStubServices())
  const desktopOnly = createExposeDesktopExtension(createStubServices())

  const desktopKeys = Object.keys(desktopOnly).sort()
  assert.deepEqual(desktopKeys, [
    'disableExtension',
    'downloadAndParseExtension',
    'enableExtension',
    'installExtension',
    'restartExtension',
    'restartExtensionHost',
    'startExtension',
    'uninstallExtension',
    'updateExtension',
    'updateExtensionSettings',
  ])
  for (const key of desktopKeys) {
    assert.equal(key in core, false, `CoreRpc must not expose desktop-only method ${key}`)
  }
})
