import type { HostAdapter } from '../adapter'
import { createCommandModule, type CommandHotKeySource, type CommandModuleDeps } from './command'
import {
  createExtensionExposeFuncs,
  createExtensionModule,
  extensionEvent,
  extensionState,
  type ExtensionExposeFuncsDeps,
  type ExtensionModuleDeps,
} from './extension'
import { createHotKeyDataModule } from './hotKey/data'
import { migrateCommonSetting, type MigrateSettingHooks } from './migrateSetting'
import { createMusicModule, type MusicModuleDeps, type MusicOnlineDeps, type MusicTrackCacheStore } from './music'
import { createMusicListModule, type MusicListModuleDeps } from './musicList'
import { createPlayerModule, type PlayerModuleDeps } from './player'
import { createResourcesModule, type ResourcesModuleDeps } from './resources'

export interface SharedHostModulesOptions {
  defaultHotKey: AnyListen.HotKey.HotKeyConfigAll
  music?: MusicModuleDeps
  player?: PlayerModuleDeps
  musicList?: MusicListModuleDeps
  resources?: ResourcesModuleDeps
  command?: CommandModuleDeps
  extension?: Omit<ExtensionModuleDeps, 'playerEvent' | 'getPlayInfo'> &
    Partial<Pick<ExtensionModuleDeps, 'playerEvent' | 'getPlayInfo'>>
}

export const createSharedHostModules = (host: HostAdapter, options: SharedHostModulesOptions) => {
  if (!host) {
    throw new TypeError(
      'createSharedHostModules: host adapter is required (received undefined/null; check for circular module initialization)'
    )
  }
  const music = createMusicModule(host, options.music)
  const player = createPlayerModule(host, options.player)
  const musicList = createMusicListModule(host, music, options.musicList)
  const resources = createResourcesModule(host, options.resources)
  const hotKeyData = createHotKeyDataModule(host, options.defaultHotKey)
  const command = createCommandModule(hotKeyData, options.command)
  const extension = createExtensionModule(host, {
    ...options.extension,
    playerEvent: options.extension?.playerEvent ?? player.playerEvent,
    getPlayInfo: options.extension?.getPlayInfo ?? player.getPlayInfo,
  })

  return {
    music,
    player,
    musicList,
    resources,
    command,
    hotKeyData,
    extension,
  }
}

export type SharedHostModules = ReturnType<typeof createSharedHostModules>

export {
  createMusicModule,
  createPlayerModule,
  createMusicListModule,
  createResourcesModule,
  createCommandModule,
  createHotKeyDataModule,
  createExtensionModule,
  createExtensionExposeFuncs,
  extensionEvent,
  extensionState,
  migrateCommonSetting,
}

export type {
  MusicModuleDeps,
  MusicOnlineDeps,
  MusicTrackCacheStore,
  PlayerModuleDeps,
  MusicListModuleDeps,
  ResourcesModuleDeps,
  CommandHotKeySource,
  CommandModuleDeps,
  ExtensionModuleDeps,
  ExtensionExposeFuncsDeps,
  MigrateSettingHooks,
}
