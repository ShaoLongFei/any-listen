import type { i18n } from '../../i18n'
import type { createBoxs, createConfigurationStore, createLogTools } from '../shared'

export interface ExtensionContext {
  resourceAction?: <T extends keyof Koda.IPCExtension.ResourceAction>(
    action: T,
    params: Parameters<Koda.IPCExtension.ResourceAction[T]>[0]
  ) => Promise<Awaited<ReturnType<Koda.IPCExtension.ResourceAction[T]>>>
  executeCommand?: (commandName: string, args: any[]) => Promise<unknown>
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
