import { createClientApp, createExposeApp } from './app'
import { createClientData } from './data'
import { createClientDiagnostics } from './diagnostics'
import { createClientDislike, createExposeDislike } from './dislike'
import { createClientDownload, createExposeDownload } from './download'
import { createClientDesktopExtension, createClientExtension, createExposeExtension } from './extension'
import { createClientHotkey, createExposeHotkey } from './hotkey'
import { createClientList, createExposeList } from './list'
import { createClientMusic } from './music'
import { createClientPlayer, createExposePlayer } from './player'
import { createClientResource } from './resource'
import { createClientSoundEffect } from './soundEffect'
import { createClientTheme } from './theme'

export type PreloadExtensionChannel = Koda.IPCExtension.CoreServerIPCActions &
  Pick<Koda.IPC.CoreRpc, 'executeCommand'>

export interface PreloadRemoteChannels {
  remote: Koda.IPC.CoreRpc
  queuePlayer?: Koda.IPCPlayer.ServerIPCActions
  queueList?: Koda.IPCList.ServerIPCActions
  queueDislike?: Koda.IPCDislikeList.ServerIPCActions
  queueDownload?: Koda.IPCDownload.ServerIPCActions
  extension?: PreloadExtensionChannel
}

export const createSharedPreloadExpose = (client: Koda.IPC.ClientIPC): Koda.IPC.ClientIPCActions<unknown> => {
  return {
    ...createExposeApp(client),
    ...createExposePlayer(client),
    ...createExposeHotkey(client),
    ...createExposeList(client),
    ...createExposeDislike(client),
    ...createExposeDownload(client),
    ...createExposeExtension(client),
  } satisfies Koda.IPC.ClientIPCActions<unknown>
}

export const createSharedPreloadClient = (channels: PreloadRemoteChannels): Koda.IPC.CoreRpc => {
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

export type SharedPreloadClient = Koda.IPC.CoreRpc

export {
  createClientApp,
  createClientData,
  createClientDesktopExtension,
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
