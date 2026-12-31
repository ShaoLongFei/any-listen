import fs from 'node:fs'
import vm from 'node:vm'

import { cloneData } from '@koda/common/utils'

import { verifyLoaderCode } from '../bundledLoader'
import { extensionEvent } from '../event'
import { extensionState } from '../state'
import { createContext } from './hostContext'
import type { VMState } from './hostContext/state'

// const createVM = () => {
//   vm.createContext()
// }

// const initContextEnv = async(preloadScript: string, extension: Extension) => {
//   const vmContext = createContext()
//   vm.runInContext(preloadScript, vmContext, {
//     filename: 'preload.js',
//   })

//   const key = randomUUID()
//   vm.runInContext(`globalThis.env_setup(${key}, ${JSON.stringify(extension)})`, vmContext, {
//     filename: 'setup.js',
//   })
//   return {
//     key,
//     vmContext,
//   }
// }

export interface Env {
  clientType: Koda.ClientType
  platform: NodeJS.Platform
  arch: NodeJS.Architecture
  locale: Koda.Locale
  i18nMessages: Record<string, string>
  version: string
}

export const createVmConetxt = async (extension: Koda.Extension.Extension, preloadScript: string) => {
  const vmState = await createContext(extension)
  vm.runInContext(preloadScript, vmState.vmContext, {
    filename: 'preload.js',
  })
  return vmState
}

export const setupVmContext = async (vmState: VMState) => {
  vm.runInContext(
    `globalThis.env_setup('${vmState.key}', ${JSON.stringify({
      id: vmState.extension.id,
      name: vmState.extension.name,
      description: vmState.extension.description,
      version: vmState.extension.version,
      author: vmState.extension.author,
      homepage: vmState.extension.homepage,
      grant: vmState.extension.grant,
      publicKey: vmState.extension.publicKey,
    } satisfies Koda.ExtensionVM.Extension)}, ${JSON.stringify({
      clientType: extensionState.clientType,
      platform: process.platform,
      arch: process.arch,
      locale: extensionState.locale,
      version: extensionState.version,
      i18nMessages: vmState.extension.i18nMessages,
    } satisfies Env)})`,
    vmState.vmContext,
    {
      filename: 'env-setup.js',
    }
  )

  for (const grant of vmState.extension.grant) {
    switch (grant) {
      case 'music_list':
        vmState.unsubscribeEvents.push(
          extensionEvent.on('musicListAction', (action: Koda.IPCList.ActionList) => {
            void vmState.preloadFuncs.musicListAction(cloneData(action))
          })
        )
        break
      case 'player':
        vmState.unsubscribeEvents.push(
          extensionEvent.on('playerEvent', (event: Koda.IPCPlayer.PlayerEvent) => {
            void vmState.preloadFuncs.playerEvent(cloneData(event))
          })
        )
        vmState.unsubscribeEvents.push(
          extensionEvent.on('playListAction', (action: Koda.IPCPlayer.PlayListAction) => {
            void vmState.preloadFuncs.playListAction(cloneData(action))
          })
        )
        vmState.unsubscribeEvents.push(
          extensionEvent.on('playHistoryListAction', (action: Koda.IPCPlayer.PlayHistoryListAction) => {
            void vmState.preloadFuncs.playHistoryListAction(cloneData(action))
          })
        )
        break
      default:
        break
    }
  }
}

export const runExtension = async (vmContext: Koda.ExtensionVM.VMContext, extension: Koda.Extension.Extension) => {
  const bytes = await fs.promises.readFile(extension.enter)
  verifyLoaderCode(extension, bytes, false)
  const code = bytes.toString('utf8')
  const runStartTime = performance.now()
  vm.runInContext(code, vmContext, {
    breakOnSigint: true,
    filename: extension.enter,
    timeout: 5_000,
  })
  return Math.round(performance.now() - runStartTime)
}
// export const runExtension = async(preloadScript: string, extension: Koda.Extension.Extension) => {
//   const vmInfo = await initContextEnv(preloadScript, extension)

//   const code = (await fs.promises.readFile(extension.enter, 'utf-8')).toString()
//   const runStartDate = performance.now()
//   vm.runInContext(code, vmInfo.vmContext, {
//     breakOnSigint: true,
//     filename: extension.name,
//     timeout: 10_000,
//   })
//   const runTotalTime = performance.now() - runStartDate
//   return {
//     ...vmInfo,
//     runTotalTime,
//   }
// }

export { destroyContext } from './hostContext'
export { resourceAction, updateI18nMessage, updateLocale } from './hostContext/preloadFuncs'
