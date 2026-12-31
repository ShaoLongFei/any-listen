export interface VMState {
  extension: Koda.Extension.Extension
  key: string
  vmContext: Koda.ExtensionVM.VMContext
  preloadFuncs: Koda.PreloadFuncs
  unsubscribeEvents: Array<() => void>
  logcat: (info: Koda.Extension.LogInfo) => void
  handleTimeout: (id: string) => void
}

export const contextState = {
  vmContexts: new Map<string, VMState>(),
}
