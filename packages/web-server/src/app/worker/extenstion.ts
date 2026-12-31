import { extensionEvent, extensionState } from '@koda/app/modules/extension'
import { startExtensionServiceWorker as _startExtensionServiceWorker, workers } from '@koda/app/modules/worker'

const registerExtensionServiceEvent = () => {
  workers.extensionServiceWorker.on('messageerror', (err) => {
    console.error('extensionServiceWorker messageerror: ', err)
  })
  workers.extensionServiceWorker.on('error', (err: Error) => {
    console.error('extensionServiceWorker error: ', err)
    extensionEvent.extensionEvent({ action: 'crash', data: err.stack ?? err.message })
  })
  workers.extensionServiceWorker.on('exit', (exitCode) => {
    console.error('extensionServiceWorker exit code: ', exitCode)
  })
}

export const startExtensionServiceWorker = async (exposedFuncs: Koda.IPCExtension.MainIPCActions) =>
  new Promise<void>((resolve, reject) => {
    extensionState.crashMessage = null
    void _startExtensionServiceWorker(resolve, exposedFuncs).then(registerExtensionServiceEvent).catch(reject)
  })
