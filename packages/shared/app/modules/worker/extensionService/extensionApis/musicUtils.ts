import { extensionState } from '../state'

export const createMusicUtils = (extension: Koda.Extension.Extension) => {
  return {
    async createProxyUrl(url: string, options?: Koda.IPCExtension.RequestOptions, cacheEnabled?: boolean) {
      return extensionState.remoteFuncs.createProxyUrl(url, options, cacheEnabled)
    },
    async writeProxyCache(url: string, data: string, encoding: 'utf-8' | 'base64' = 'base64') {
      return extensionState.remoteFuncs.writeProxyCache(url, new Uint8Array(Buffer.from(data, encoding)))
    },
  } as const
}
