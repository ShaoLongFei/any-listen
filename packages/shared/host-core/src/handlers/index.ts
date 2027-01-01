import type { HostAdapter } from '../adapter'
import type { SharedHostModules } from '../modules'
import { type AppHandlerOptions, createExposeApp } from './app'
import { createExposeData } from './data'
import { createExposeDiagnostics } from './diagnostics'
import { createExposeDislike } from './dislike'
import { createExposeDownload, type DownloadHandlerOptions } from './download'
import { createExposeCoreExtension, createExposeDesktopExtension } from './extension'
import { createExposeHotkey, type HotkeyHandlerOptions } from './hotkey'
import { createExposeList } from './list'
import { createExposeMusic, type MusicHandlerOptions } from './music'
import { createExposePlayer } from './player'
import { bindSharedServerPush, type SharedServerPushDeps } from './push'
import { createExposeResource } from './resource'
import { createExposeSoundEffect } from './soundEffect'
import { createExposeTheme, type ThemeHandlerOptions } from './theme'

export interface SharedHandlersOptions {
  app?: AppHandlerOptions
  download?: DownloadHandlerOptions
  hotkey?: HotkeyHandlerOptions
  music?: MusicHandlerOptions
  theme?: ThemeHandlerOptions
}

export function createSharedMainHandlers<TSession>(
  host: HostAdapter<TSession>,
  services: SharedHostModules,
  options: SharedHandlersOptions = {}
) {
  if (!host) {
    throw new TypeError(
      'createSharedMainHandlers: host adapter is required (received undefined/null; check for circular module initialization)'
    )
  }
  return {
    ...createExposeApp(host, services, options.app),
    ...createExposePlayer(host, services),
    ...createExposeData(host),
    ...createExposeDiagnostics(host),
    ...createExposeHotkey(services, options.hotkey),
    ...createExposeList(services),
    ...createExposeMusic(host, services, options.music),
    ...createExposeResource<TSession>(),
    ...createExposeDislike<TSession>(),
    ...createExposeDownload(host, options.download),
    ...createExposeTheme<TSession>(options.theme),
    ...createExposeCoreExtension<TSession>(services),
    ...createExposeSoundEffect(host),
  }
}

export type SharedMainHandlers<TSession = unknown> = ReturnType<typeof createSharedMainHandlers<TSession>>

export { bindSharedServerPush, createExposeCoreExtension, createExposeDesktopExtension, createExposeDiagnostics }
export type {
  AppHandlerOptions,
  DownloadHandlerOptions,
  HotkeyHandlerOptions,
  MusicHandlerOptions,
  SharedServerPushDeps,
  ThemeHandlerOptions,
}
