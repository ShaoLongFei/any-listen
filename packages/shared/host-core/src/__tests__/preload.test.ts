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

const createChannelSpy = <T = Koda.IPC.CoreRpc>(channel: string, calls: CallRecord[]): T => {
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
  ) as T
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
  ) as Koda.IPC.ClientIPC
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
  const playerEvent = { action: 'statusText', data: 'ok' } as unknown as Koda.IPCPlayer.PlayerEvent
  const listAction = { action: 'list_remove', data: ['id-1'] } as unknown as Koda.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as Koda.IPCDislikeList.ActionList
  const getMusicUrlInfo: Koda.IPCMusic.GetMusicUrlInfo = {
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
    } as unknown as Koda.Music.MusicInfoOnline,
  }

  await client.playerEvent(playerEvent)
  await client.getPlayInfo()
  await client.listAction(listAction)
  await client.dislikeAction(dislikeAction)
  await client.downloadGetOverview()
  await client.getExtensionList()
  await client.executeCommand('ext.test', ['arg-1', 2])
  await client.getMusicUrl(getMusicUrlInfo)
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

  const playerEvent = { action: 'lyricText', data: 'line' } as unknown as Koda.IPCPlayer.PlayerEvent
  const listAction = { action: 'list_remove', data: ['id-2'] } as unknown as Koda.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as Koda.IPCDislikeList.ActionList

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
  const dlEvent: Koda.DownloadV2.DownloadEvent = {
    type: 'task_progress',
    taskId: 't1',
    trackKey: 'wy:1',
    progressBytes: 512,
    totalBytes: 1024,
  }
  const settingPatch = { 'theme.id': 'x' } as unknown as Partial<Koda.AppSetting>
  const playerAction = { action: 'pause' } as unknown as Koda.IPCPlayer.ActionPlayer
  const listAction = { action: 'list_remove', data: ['a'] } as unknown as Koda.IPCList.ActionList
  const dislikeAction = { action: 'dislike_music_clear' } as unknown as Koda.IPCDislikeList.ActionList
  const extensionAction = { action: 'started' } as unknown as Koda.IPCExtension.EventExtension
  const hotkeyConfig = {} as unknown as Koda.HotKey.Enable

  await expose.settingChanged(fakeSocket, ['theme.id' as keyof Koda.AppSetting], settingPatch)
  await expose.downloadEvent(fakeEvent, dlEvent)
  await expose.playerAction(fakeEvent, playerAction)
  await expose.listAction(fakeSocket, listAction)
  await expose.dislikeAction(fakeSocket, dislikeAction)
  await expose.extensionEvent(fakeEvent, extensionAction)
  await expose.hotKeyEnabled(fakeEvent, hotkeyConfig)
  await expose.cacheUpdated(fakeEvent, 'resource')
  await expose.audioResolveStage(fakeEvent, 'trace-1', 'primary')
  await expose.executeCommand(fakeEvent, 'cmd.run', ['payload'])

  assert.deepEqual(calls, [
    { method: 'settingChanged', args: [['theme.id'], settingPatch] },
    { method: 'downloadEvent', args: [dlEvent] },
    { method: 'playerAction', args: [playerAction] },
    { method: 'listAction', args: [listAction] },
    { method: 'dislikeAction', args: [dislikeAction] },
    { method: 'extensionEvent', args: [extensionAction] },
    { method: 'hotKeyEnabled', args: [hotkeyConfig] },
    { method: 'cacheUpdated', args: ['resource'] },
    { method: 'audioResolveStage', args: ['trace-1', 'primary'] },
    { method: 'executeCommand', args: ['cmd.run', ['payload']] },
  ])
})
