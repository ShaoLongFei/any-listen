import type { ExtensionContext, ExtensionHostContext } from '../worker/extensionService/internalExtension/extensions/type'
import { BuiltInSourceEngine } from './engine'

export { BuiltInSourceEngine, resolveLxSourceRoot, toLXMusicInfo, type SourceScriptDescriptor } from './engine'
export { createLXScriptSandbox, type LXScriptInfo, type SandboxInstance } from './sandbox'

export const SOURCE_ENGINE_EXTENSION_ID = 'lx-api-source-loader'
export const SOURCE_ENGINE_VERSION = '0.1.7-native.1'

const SOURCE_PLATFORMS = ['kw', 'kg', 'tx', 'wy', 'mg'] as const

export const pkg: AnyListen.Extension.Manifest = {
  id: SOURCE_ENGINE_EXTENSION_ID,
  name: 'Built-in LX Source Engine',
  description: '内置多音源解析引擎（VM 沙盒隔离执行）',
  icon: '',
  version: SOURCE_ENGINE_VERSION,
  target_engine: '1.3.0',
  author: 'Any Listen Built-in',
  homepage: '',
  license: 'Apache-2.0',
  categories: [],
  tags: [],
  grant: ['internet', 'isolate_context'],
  contributes: {
    resource: SOURCE_PLATFORMS.map((id) => ({
      id,
      name: id.toUpperCase(),
      resource: ['musicUrl'],
    })),
  },
  main: '',
  publicKey: '',
}

let singletonEngine: BuiltInSourceEngine | null = null

export const getBuiltInSourceEngine = (): BuiltInSourceEngine => {
  singletonEngine ??= new BuiltInSourceEngine()
  return singletonEngine
}

export const setup = async (
  _extension: AnyListen.Extension.Extension,
  context: ExtensionHostContext
): Promise<ExtensionContext> => {
  const engine = new BuiltInSourceEngine({
    log: context.logcat,
  })
  singletonEngine = engine
  await engine.init()

  return {
    async executeCommand(commandName, args) {
      switch (commandName) {
        case 'enumerate':
          return engine.enumerate()
        case 'ready':
          return engine.init()
        case 'resolve':
          return engine.resolve(
            args[0] as string,
            args[1] as AnyListen.Music.MusicInfoOnline,
            (args[2] as string | undefined) || '128k'
          )
        default:
          throw new Error(`Unknown BuiltInSourceEngine command: ${commandName}`)
      }
    },
    resourceAction<T extends keyof AnyListen.IPCExtension.ResourceAction>(
      action: T,
      params: Parameters<AnyListen.IPCExtension.ResourceAction[T]>[0]
    ): Promise<Awaited<ReturnType<AnyListen.IPCExtension.ResourceAction[T]>>> {
      if (action === 'musicUrl') {
        const p = params as Parameters<AnyListen.IPCExtension.ResourceAction['musicUrl']>[0]
        return engine.getMusicUrl(p.musicInfo, p.quality || '128k').then(async ({ url, quality }) => ({
          quality: quality as AnyListen.Music.Quality,
          url: await context.createProxyUrl(url, {}, true),
        })) as Promise<Awaited<ReturnType<AnyListen.IPCExtension.ResourceAction[T]>>>
      }
      return Promise.reject(new Error(`Built-in source engine does not implement action: ${String(action)}`))
    },
  }
}
