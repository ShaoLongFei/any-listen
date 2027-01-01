export interface DesktopExtensionBoxTools {
  showBox<T>(key: string, extId: string, run: () => Promise<T>): Promise<T>
  closeBox(key: string, message?: string): void
}

export interface DesktopHostBridge {
  getWebContents: () => Electron.WebContents | null | undefined
  getAppCacheSize: () => Promise<number>
  clearAppCache: () => Promise<void>
  updateSetting: (setting: Partial<Koda.AppSetting>) => void
  getRendererIPC: () => Koda.IPC.ClientIPC | null
  relayLyricWindowSnapshot?: (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => Promise<void>
  boxTools: DesktopExtensionBoxTools
}

const uninitializedError = (name: string) => new Error(`Desktop host bridge not initialized: ${name}`)

let bridge: DesktopHostBridge = {
  getWebContents: () => undefined,
  getAppCacheSize: async () => {
    throw uninitializedError('getAppCacheSize')
  },
  clearAppCache: async () => {
    throw uninitializedError('clearAppCache')
  },
  updateSetting: () => {
    throw uninitializedError('updateSetting')
  },
  getRendererIPC: () => null,
  boxTools: {
    showBox: async () => {
      throw uninitializedError('boxTools.showBox')
    },
    closeBox: () => {
      throw uninitializedError('boxTools.closeBox')
    },
  },
}

export function registerDesktopHostBridge(next: DesktopHostBridge): void {
  bridge = next
}

export function getDesktopHostBridge(): DesktopHostBridge {
  return bridge
}
