import '@koda/types'

declare global {
  namespace Koda {
    type HostFuncs = WrapPromiseRecord<IPCExtension.PreloadIPCActions>
  }
}
