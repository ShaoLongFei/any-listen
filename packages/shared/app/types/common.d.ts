import '@koda/types/types/extension'
import '@koda/types/types/extension_vm'

declare global {
  namespace Koda {
    type PreloadFuncs = WarpPromiseRecord<IPCExtension.ExtensionIPCActions>
  }
}
