import { createClientApp, createExposeApp } from './app'
import { createClientData } from './data'
import { createClientDiagnostics } from './diagnostics'
import { createClientDislike, createExposeDislike } from './dislike'
import { createClientDownload, createExposeDownload } from './download'
import { createClientExtension, createExposeExtension } from './extension'
import { createClientHotkey, createExposeHotkey } from './hotkey'
import { createClientList, createExposeList } from './list'
import { createClientMusic } from './music'
import { createClientPlayer, createExposePlayer } from './player'
import { createClientResource } from './resource'
import { createClientSoundEffect } from './soundEffect'
import { createClientTheme } from './theme'

export type PreloadExtensionChannel = AnyListen.IPCExtension.ServerIPCActions &
  Pick<AnyListen.IPC.ServerCommonActions, 'executeCommand'>

export interface PreloadRemoteChannels {
  remote: AnyListen.IPC.ServerIPC
  queuePlayer?: AnyListen.IPCPlayer.ServerIPCActions
  queueList?: AnyListen.IPCList.ServerIPCActions
  queueDislike?: AnyListen.IPCDislikeList.ServerIPCActions
  queueDownload?: AnyListen.IPCDownload.ServerIPCActions
  extension?: PreloadExtensionChannel
}

export const createSharedPreloadExpose = (client: AnyListen.IPC.ClientIPC): AnyListen.IPC.ClientIPCActions<unknown> => {
  return {
    ...createExposeApp(client),
    ...createExposePlayer(client),
    ...createExposeHotkey(client),
    ...createExposeList(client),
    ...createExposeDislike(client),
    ...createExposeDownload(client),
    ...createExposeExtension(client),
  } satisfies AnyListen.IPC.ClientIPCActions<unknown>
}

export const createSharedPreloadClient = (channels: PreloadRemoteChannels) => {
  return {
    ...createClientApp(channels),
    ...createClientPlayer(channels),
    ...createClientData(channels),
    ...createClientDiagnostics(channels),
    ...createClientHotkey(channels),
    ...createClientList(channels),
    ...createClientMusic(channels),
    ...createClientResource(channels),
    ...createClientDislike(channels),
    ...createClientDownload(channels),
    ...createClientTheme(channels),
    ...createClientExtension(channels),
    ...createClientSoundEffect(channels),
  }
}

export type SharedPreloadClient = ReturnType<typeof createSharedPreloadClient>

export {
  createClientApp,
  createClientData,
  createClientDiagnostics,
  createClientDislike,
  createClientDownload,
  createClientExtension,
  createClientHotkey,
  createClientList,
  createClientMusic,
  createClientPlayer,
  createClientResource,
  createClientSoundEffect,
  createClientTheme,
  createExposeApp,
  createExposeDislike,
  createExposeDownload,
  createExposeExtension,
  createExposeHotkey,
  createExposeList,
  createExposePlayer,
}
