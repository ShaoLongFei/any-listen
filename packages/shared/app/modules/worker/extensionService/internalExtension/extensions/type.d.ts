import type { i18n } from '../../i18n'
import type { createBoxs, createConfigurationStore, createLogTools } from '../shared'

export interface InternalSourceScriptDescriptor {
  id: string
  name: string
  sources: Record<string, string[]>
}

export interface InternalSourceProvider {
  enumerate: () => Promise<InternalSourceScriptDescriptor[]>
  ready: () => Promise<void>
  resolve: (
    scriptId: string,
    musicInfo: Koda.Music.MusicInfoOnline,
    quality?: Koda.Music.Quality
  ) => Promise<Koda.IPCExtension.MusicUrlInfo>
}

export interface ExtensionContext {
  resourceAction?: <T extends keyof Koda.IPCExtension.ResourceAction>(
    action: T,
    params: Parameters<Koda.IPCExtension.ResourceAction[T]>[0]
  ) => Promise<Awaited<ReturnType<Koda.IPCExtension.ResourceAction[T]>>>
  sourceProvider?: InternalSourceProvider
  executeCommand?: (commandName: string, args: unknown[]) => Promise<unknown>
}

export type Logcat = Awaited<ReturnType<typeof createLogTools>>
export type Boxs = Awaited<ReturnType<typeof createBoxs>>
export type Configs = Awaited<ReturnType<typeof createConfigurationStore>>

export type ExtensionHostContext = {
  logcat: Logcat
  i18n: typeof i18n
} & Boxs &
  Configs &
  Pick<
    Koda.IPCExtension.PreloadIPCActions,
    | 'writeFile'
    | 'readFile'
    | 'removeFile'
    | 'fileExists'
    | 'listFiles'
    | 'statFile'
    | 'getConfigs'
    | 'createProxyUrl'
    | 'writeProxyCache'
    | 'executeCommand'
    | 'getCommands'
  >
