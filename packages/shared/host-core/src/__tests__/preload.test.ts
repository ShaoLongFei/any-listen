import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createClientApp,
  createClientDiagnostics,
  createSharedPreloadClient,
  createSharedPreloadExpose,
  type PreloadRemoteChannels,
} from '../preload'

interface CallRecord {
  channel: string
  method: string
  args: unknown[]
}

const createChannelSpy = (channel: string, calls: CallRecord[]) => {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined
        return async (...args: unknown[]) => {
          calls.push({ channel, method: prop, args })
          return { channel, method: prop, args }
        }
      },
    }
  ) as AnyListen.IPC.ServerIPC
}

const createClientSpy = (calls: Array<{ method: string; args: unknown[] }>) => {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined
        return async (...args: unknown[]) => {
          calls.push({ method: prop, args })
          return { method: prop, args }
        }
      },
    }
  ) as AnyListen.IPC.ClientIPC
}

test('createSharedPreloadClient routes domain calls to dedicated queue/extension channels when supplied', async () => {
  const calls: CallRecord[] = []
  const channels: PreloadRemoteChannels = {
    remote: createChannelSpy('remote', calls),
    queuePlayer: createChannelSpy('queuePlayer', calls),
    queueList: createChannelSpy('queueList', calls),
    queueDislike: createChannelSpy('queueDislike', calls),
    queueDownload: createChannelSpy('queueDownload', calls),
    extension: createChannelSpy('extension', calls),
  }

  const client = createSharedPreloadClient(channels)
  const playerEvent = { action: 'statusText', data: 'ok' } as unknown as AnyListen.IPCPlayer.PlayerEvent
  const listAction = { action: 'list_remove', data: ['id-1'] } as unknown as AnyListen.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as AnyListen.IPCDislikeList.ActionList
  const getMusicUrlInfo: AnyListen.IPCMusic.GetMusicUrlInfo = {
    musicInfo: {
      id: 'track-1',
      name: 'Song track-1',
      singer: 'Artist',
      source: 'kw',
      interval: '03:00',
      meta: {
        songId: 'track-1',
        albumName: 'Album',
        picUrl: '',
        qualitys: [{ type: '128k', size: '3MB' }],
        _qualitys: { '128k': { size: '3MB' } },
      },
    } as unknown as AnyListen.Music.MusicInfoOnline,
  }

  await client.playerEvent(playerEvent)
  await client.getPlayInfo()
  await client.listAction(listAction)
  await client.dislikeAction(dislikeAction)
  await client.downloadGetOverview()
  await client.getExtensionList()
  await client.executeCommand('ext.test', ['arg-1', 2])
  await client.getMusicUrl(getMusicUrlInfo)
  await client.listTrackSourceCandidates(getMusicUrlInfo.musicInfo)
  await client.getTrackSourcePreference(getMusicUrlInfo.musicInfo)
  await client.saveTrackSourcePreference({
    track: getMusicUrlInfo.musicInfo,
    candidate: getMusicUrlInfo.musicInfo,
  })
  await client.clearTrackSourcePreference(getMusicUrlInfo.musicInfo)
  await client.getSourceDiagnostics()
  await client.getAppInfo()

  assert.deepEqual(calls, [
    { channel: 'queuePlayer', method: 'playerEvent', args: [playerEvent] },
    { channel: 'queuePlayer', method: 'getPlayInfo', args: [] },
    { channel: 'queueList', method: 'listAction', args: [listAction] },
    { channel: 'queueDislike', method: 'dislikeAction', args: [dislikeAction] },
    { channel: 'queueDownload', method: 'downloadGetOverview', args: [] },
    { channel: 'extension', method: 'getExtensionList', args: [] },
    { channel: 'extension', method: 'executeCommand', args: ['ext.test', ['arg-1', 2]] },
    { channel: 'remote', method: 'getMusicUrl', args: [getMusicUrlInfo] },
    { channel: 'remote', method: 'listTrackSourceCandidates', args: [getMusicUrlInfo.musicInfo] },
    { channel: 'remote', method: 'getTrackSourcePreference', args: [getMusicUrlInfo.musicInfo] },
    {
      channel: 'remote',
      method: 'saveTrackSourcePreference',
      args: [{ track: getMusicUrlInfo.musicInfo, candidate: getMusicUrlInfo.musicInfo }],
    },
    { channel: 'remote', method: 'clearTrackSourcePreference', args: [getMusicUrlInfo.musicInfo] },
    { channel: 'remote', method: 'getSourceDiagnostics', args: [] },
    { channel: 'remote', method: 'getAppInfo', args: [] },
  ])

  // preload/app.ts must never define executeCommand (owned solely by preload/extension.ts)
  const appClient = createClientApp(channels)
  assert.equal('executeCommand' in appClient, false)

  // preload/diagnostics.ts exposes only read-only getSourceDiagnostics
  const diagnosticsClient = createClientDiagnostics(channels)
  assert.deepEqual(Object.keys(diagnosticsClient), ['getSourceDiagnostics'])
})

test('createSharedPreloadClient falls back all optional channels to remote (Desktop mode)', async () => {
  const calls: CallRecord[] = []
  const remote = createChannelSpy('remote', calls)
  const client = createSharedPreloadClient({ remote })

  const playerEvent = { action: 'lyricText', data: 'line' } as unknown as AnyListen.IPCPlayer.PlayerEvent
  const listAction = { action: 'list_remove', data: ['id-2'] } as unknown as AnyListen.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as AnyListen.IPCDislikeList.ActionList

  await client.playerEvent(playerEvent)
  await client.getPlayInfo()
  await client.listAction(listAction)
  await client.dislikeAction(dislikeAction)
  await client.downloadGetOverview()
  await client.getExtensionList()
  await client.executeCommand('ext.fallback', [true])
  await client.getSourceDiagnostics()
  await client.getAppInfo()

  assert.deepEqual(calls, [
    { channel: 'remote', method: 'playerEvent', args: [playerEvent] },
    { channel: 'remote', method: 'getPlayInfo', args: [] },
    { channel: 'remote', method: 'listAction', args: [listAction] },
    { channel: 'remote', method: 'dislikeAction', args: [dislikeAction] },
    { channel: 'remote', method: 'downloadGetOverview', args: [] },
    { channel: 'remote', method: 'getExtensionList', args: [] },
    { channel: 'remote', method: 'executeCommand', args: ['ext.fallback', [true]] },
    { channel: 'remote', method: 'getSourceDiagnostics', args: [] },
    { channel: 'remote', method: 'getAppInfo', args: [] },
  ])
})

test('createSharedPreloadExpose strips leading event/socket argument before calling clientCall', async () => {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const expose = createSharedPreloadExpose(createClientSpy(calls))

  const fakeSocket = { kind: 'socket' }
  const fakeEvent = { kind: 'ipc-event' }
  const overview = { tasks: [], collections: [] } as unknown as AnyListen.DownloadV2.DownloadOverview
  const settingPatch = { 'theme.id': 'x' } as unknown as Partial<AnyListen.AppSetting>
  const playerAction = { action: 'pause' } as unknown as AnyListen.IPCPlayer.ActionPlayer
  const listAction = { action: 'list_remove', data: ['a'] } as unknown as AnyListen.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as AnyListen.IPCDislikeList.ActionList
  const extensionAction = { action: 'started' } as unknown as AnyListen.IPCExtension.EventExtension
  const hotkeyConfig = {} as unknown as AnyListen.HotKey.Enable

  await expose.settingChanged(fakeSocket, ['theme.id' as keyof AnyListen.AppSetting], settingPatch)
  await expose.downloadStateChanged(fakeEvent, overview)
  await expose.playerAction(fakeEvent, playerAction)
  await expose.listAction(fakeSocket, listAction)
  await expose.dislikeAction(fakeSocket, dislikeAction)
  await expose.extensionEvent(fakeEvent, extensionAction)
  await expose.hotKeyEnabled(fakeEvent, hotkeyConfig)
  await expose.executeCommand(fakeEvent, 'cmd.run', ['payload'])

  assert.deepEqual(calls, [
    { method: 'settingChanged', args: [['theme.id'], settingPatch] },
    { method: 'downloadStateChanged', args: [overview] },
    { method: 'playerAction', args: [playerAction] },
    { method: 'listAction', args: [listAction] },
    { method: 'dislikeAction', args: [dislikeAction] },
    { method: 'extensionEvent', args: [extensionAction] },
    { method: 'hotKeyEnabled', args: [hotkeyConfig] },
    { method: 'executeCommand', args: ['cmd.run', ['payload']] },
  ])
})
