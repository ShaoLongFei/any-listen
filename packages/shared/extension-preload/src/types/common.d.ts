import '@koda/types/types/extension'
import '@koda/types/types/extension_vm'

declare global {
  namespace Koda {
    // type HostFuncs = WarpPromiseRecord<Record<string, (...args: any[]) => any>>
    type HostFuncs = WarpPromiseRecord<IPCExtension.PreloadIPCActions>
  }
}
